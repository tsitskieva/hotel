import "./guestsCheckEnv";
import { siteConfig } from "@/config/site.config";
import { quoteRequest } from "@/lib/bookingQuote";
import { draftReducer, initialDraft, placementReady, type DraftAction, type DraftContext, type DraftState } from "@/lib/bookingDraft";
import { bookingRequestBody, draftTotals, serviceSummaryLines } from "@/lib/bookingFlowTotals";
import { suggestRooms } from "@/lib/bookingSuggestion";
import { listActiveServices } from "@/lib/db/services";
import { shiftDays, hotelToday } from "@/lib/dates";
import { calculateRoomTotal } from "@/lib/pricing";
import { guestRequestRooms } from "@/lib/requestServices";
import { getActiveRooms } from "@/lib/rooms";
import { parseGuestRequest } from "@/lib/validation";

/**
 * Цена на странице заявки равна серверной (задание на страницу бронирования, раздел 0.5): черновики проходят настоящий путь
 * редьюсер → `bookingRequestBody` → `parseGuestRequest` → `quoteRequest` и сравниваются с `draftTotals` по итогу и по
 * каждому номеру. Цену карточки, цену подобранного варианта и строки услуг в сводке сверяет с тем же расчётом.
 *
 *   npm run check:booking-price
 *
 * Временная база (scripts/guestsCheckEnv.ts), рабочая не открывается, записей нет. Случайность с постоянным зерном:
 * провал воспроизводится. Пустая проверка (нет услуг, нет платных услуг, мало сверок) — тоже провал. Любой провал — код 1.
 */

let failures = 0;
let total = 0;

function check(name: string, ok: boolean, detail?: unknown) {
  total += 1;
  if (ok) return;
  failures += 1;
  console.error(`ПРОВАЛ: ${name}${detail === undefined ? "" : ` — ${JSON.stringify(detail)}`}`);
}

let seed = 20261101;
function random(max: number): number {
  seed = (seed * 1664525 + 1013904223) % 4294967296;
  return Math.floor((seed / 4294967296) * max);
}

const rooms = getActiveRooms();
const services = listActiveServices().map(({ id, name, description, price, unit, bookingScope, category }) => ({ id, name, description, price, unit, bookingScope, category }));
const maxRooms = siteConfig.booking.maxRoomsPerRequest;
const today = hotelToday();

check("в базе есть категории", rooms.length > 0);
check("в базе есть услуги, и платные тоже", services.length > 0 && services.some((service) => service.price > 0));
const units = new Set(services.map((service) => service.unit));

function ctxFor(): DraftContext {
  return {
    categories: rooms.map((room) => ({ id: room.id, capacity: room.capacity, units: room.unitsCount })),
    availability: { status: "ready", free: Object.fromEntries(rooms.map((room) => [room.id, room.unitsCount])) },
    maxRooms,
    requestServiceIds: services.filter((service) => service.bookingScope === "request").map((service) => service.id),
  };
}

/** То же, что ручка `POST /api/bookings` делает с телом перед записью */
function serverRooms<T extends { upsellIds: string[] }>(parsedRooms: T[]): T[] {
  return guestRequestRooms(parsedRooms, (id) => services.find((service) => service.id === id)?.bookingScope === "request");
}

function run(state: DraftState, ...actions: DraftAction[]): DraftState {
  return actions.reduce(draftReducer, state);
}

/** Сравнение одного готового черновика с сервером */
function compare(label: string, state: DraftState) {
  const body = {
    ...bookingRequestBody({ ...state, contact: { name: "Проверка Цены", phone: "+7 (900) 000-00-00", email: "" } }),
  };
  const parsed = parseGuestRequest(body, { maxRooms });
  if (!parsed.success) {
    check(`${label}: сервер принимает тело`, false, parsed.error.flatten());
    return false;
  }
  const quote = quoteRequest({ checkIn: parsed.data.checkIn, checkOut: parsed.data.checkOut, rooms: serverRooms(parsed.data.rooms) });
  if (!quote.ok) {
    check(`${label}: сервер считает заявку`, false, quote);
    return false;
  }
  const totals = draftTotals(state, rooms, services);
  check(`${label}: итог совпадает`, totals.total === quote.totalPrice, { client: totals.total, server: quote.totalPrice });
  const requestIds = ctxFor().requestServiceIds ?? [];
  check(`${label}: услуга всей заявки только в первом номере`, state.rooms.slice(1).every((room) => !room.services.some((id) => requestIds.includes(id))));
  check(`${label}: каждый номер совпадает`, quote.rooms.every((room, index) => room.totalPrice === totals.rooms[index].total && room.room.id === totals.rooms[index].roomId));
  check(`${label}: сводка услуг складывается в сумму услуг`, serviceSummaryLines(totals).reduce((sum, line) => sum + line.amount, 0) === totals.servicesAmount);
  return true;
}

/** Черновик: случайные номера, гости расселены в пределах вместимости, случайные услуги */
function randomDraft(roomsWanted: number, nights: number): DraftState | null {
  const ctx = ctxFor();
  const checkIn = shiftDays(today, 3 + random(60));
  const picks: string[] = [];
  const left = new Map(rooms.map((room) => [room.id, room.unitsCount]));
  for (let i = 0; i < roomsWanted; i += 1) {
    const open = rooms.filter((room) => (left.get(room.id) ?? 0) > 0);
    if (open.length === 0) return null;
    const room = open[random(open.length)];
    left.set(room.id, (left.get(room.id) ?? 0) - 1);
    picks.push(room.id);
  }
  const placement = picks.map((id) => {
    const capacity = rooms.find((room) => room.id === id)?.capacity ?? 1;
    const adults = 1 + random(capacity);
    return { adults, children: random(capacity - adults + 1) };
  });
  const party = { adults: placement.reduce((sum, p) => sum + p.adults, 0), children: placement.reduce((sum, p) => sum + p.children, 0) };

  let state = run(initialDraft({ checkIn, checkOut: shiftDays(checkIn, nights), party }), { type: "addRooms", roomIds: picks, ctx });
  if (state.rooms.length !== picks.length) return null;
  // Один номер расселяется сам, но состав его ровно и заполняет; при двух и больше — руками, настоящими действиями
  if (state.rooms.length > 1) {
    state.rooms.forEach((room, index) => {
      for (const kind of ["adults", "children"] as const) {
        for (let n = 0; n < placement[index][kind]; n += 1) state = run(state, { type: "changeGuests", key: room.key, kind, delta: 1, ctx });
      }
    });
  }
  for (const room of state.rooms) {
    for (const service of services) {
      if (random(3) === 0) state = run(state, { type: "toggleService", key: room.key, serviceId: service.id, ctx });
    }
  }
  return placementReady(state, ctx) ? state : null;
}

let compared = 0;
let withServices = 0;
let withRequestLevel = 0;
let withRoomLevel = 0;
for (const nights of [1, 2, 3, 7, 14, 30, 365]) {
  for (let roomsWanted = 1; roomsWanted <= maxRooms; roomsWanted += 1) {
    for (let attempt = 0; attempt < 12; attempt += 1) {
      const state = randomDraft(roomsWanted, nights);
      if (!state) continue;
      if (compare(`ночей ${nights}, номеров ${roomsWanted}, попытка ${attempt}`, state)) compared += 1;
      if (state.rooms.some((room) => room.services.length > 0)) withServices += 1;
      const scopes = state.rooms.flatMap((room) => room.services).map((id) => services.find((service) => service.id === id)?.bookingScope);
      if (scopes.includes("request")) withRequestLevel += 1;
      if (scopes.includes("room")) withRoomLevel += 1;
    }
  }
}
check("сверок достаточно, проверка не пустая", compared >= 100, compared);
check("сверки с услугами были", withServices >= 50, withServices);
check("сверки с услугами всей заявки были", withRequestLevel >= 50, withRequestLevel);
check("сверки с услугами «на номер» были", withRoomLevel >= 50, withRoomLevel);
check("среди услуг базы есть расчёт «с человека»", units.has("per_person") || units.has("per_person_per_night"));

// Цена карточки: без услуг итог одного номера равен calculateRoomTotal, который показывает карточка
for (const room of rooms) {
  const ctx = ctxFor();
  for (const nights of [1, 4, 30]) {
    const checkIn = shiftDays(today, 5);
    const state = run(initialDraft({ checkIn, checkOut: shiftDays(checkIn, nights), party: { adults: 1, children: 0 } }), { type: "addRoom", roomId: room.id, ctx });
    const totals = draftTotals(state, rooms, services);
    check(`цена карточки «${room.name}», ночей ${nights}`, totals.total === calculateRoomTotal({ pricePerNight: room.pricePerNight, nights }));
    compare(`один номер «${room.name}», ночей ${nights}`, state);
  }
}

// Подбор варианта: показанная сумма равна итогу заявки после расселения
{
  const ctx = ctxFor();
  const largest = Math.max(...rooms.map((room) => room.capacity));
  const need = largest + 1;
  const adults = need;
  const nights = 4;
  const suggestion = suggestRooms(
    rooms.map((room) => ({ id: room.id, capacity: room.capacity, free: room.unitsCount, pricePerNight: room.pricePerNight })),
    need,
    { maxRooms, adults }
  );
  check("вариант для компании больше самого большого номера найден", suggestion !== null);
  if (suggestion) {
    const shown = suggestion.roomIds.reduce((sum, id) => sum + calculateRoomTotal({ pricePerNight: rooms.find((room) => room.id === id)?.pricePerNight ?? 0, nights }), 0);
    const checkIn = shiftDays(today, 10);
    let state = run(initialDraft({ checkIn, checkOut: shiftDays(checkIn, nights), party: { adults, children: 0 } }), { type: "addRooms", roomIds: suggestion.roomIds, ctx });
    check("вариант добавлен пустым", state.rooms.every((room) => room.adults === 0));
    let waiting = adults;
    // Сначала по взрослому в каждый номер, остальных — куда есть место
    for (const room of state.rooms) {
      state = run(state, { type: "changeGuests", key: room.key, kind: "adults", delta: 1, ctx });
      waiting -= 1;
    }
    for (const room of state.rooms) {
      const capacity = rooms.find((category) => category.id === room.roomId)?.capacity ?? 1;
      for (let taken = 1; taken < capacity && waiting > 0; taken += 1) {
        state = run(state, { type: "changeGuests", key: room.key, kind: "adults", delta: 1, ctx });
        waiting -= 1;
      }
    }
    check("вариант расселяется полностью", placementReady(state, ctx));
    check("сумма варианта равна итогу заявки", draftTotals(state, rooms, services).total === shown);
    compare("подобранный вариант", state);
  }
}

console.log(failures === 0 ? `Цена на клиенте и сервере: все ${total} проверок прошли (сверок заявок: ${compared}).` : `Провалов: ${failures} из ${total}.`);
process.exit(failures === 0 ? 0 : 1);
