/**
 * Черновик заявки на странице `/booking` (задача 11, этап 4а) — чистые правила без React, без
 * базы и без часов: состояние, редьюсер и производные величины. Страница только показывает
 * то, что здесь решено, а `scripts/booking-draft-check.ts` проверяет эти правила напрямую.
 *
 * Принципы (план задачи 11, раздел 5, этап 4):
 *  — номера выбирает гость сам, автоподбора категорий нет;
 *  — «+» блокируется всегда с причиной (`addBlock`): ни одно ограничение не работает молча;
 *  — смена дат и гостей ничего не переписывает: выбор остаётся как был, а то, что перестало
 *    подходить, называется в `roomsIssues` / `guestsIssues` и не даёт пройти дальше;
 *  — убранный номер с гостями не пропадает молча: он ложится в `removed`, его можно вернуть;
 *  — наличие приходит снаружи (`DraftContext.availability`) — это ответ `GET /api/availability/stay`,
 *    то есть та же функция `freeUnitsOf`, по которой сервер потом принимает заявку. Второго
 *    расчёта занятости здесь нет.
 *
 * Состав гостей — `Party | null`. `null` значит «гость состав не выбирал» и не равен «1 взрослый»:
 * без состава наличие по датам работает, а проверки, которым нужны гости (вместимость, взрослый
 * в номере), не выполняются — вместо них переход дальше закрывает причина `no_guests`. Состав
 * появляется только из явного выбора гостя или явных параметров адреса.
 *
 * Номер в черновике — объект `{ roomId, adults, children }`: возраст детей и проживание без
 * взрослого позже добавляются полями, без смены формы (план, раздел 4, «Дети»). Правило «в номере
 * нужен взрослый» живёт в одном месте — `MIN_ADULTS_PER_ROOM`.
 */

import { parseShortlist, serializeShortlist } from "@/lib/roomsShortlist";

/** Предел гостей одного вида в заявке — технический, как в zod на сервере (`lib/validation.ts`) */
export const MAX_GUESTS_OF_KIND = 50;

/** Сколько взрослых нужно в каждом номере. Единственное место правила на пути гостя в черновике */
export const MIN_ADULTS_PER_ROOM = 1;

/** Сколько убранных номеров с гостями помним для «Вернуть» */
const REMOVED_MEMORY = 10;

/** Состав гостей, который гость указал сам. Взрослых хотя бы один — иначе состава нет (`makeParty`) */
export interface Party {
  adults: number;
  children: number;
}

/**
 * Состав из счётчиков: меньше одного взрослого — состава нет (`null`), дети без взрослого его не
 * образуют. Единственное место этого правила; предел — технический, как в zod на сервере.
 */
export function makeParty(adults: number, children: number): Party | null {
  if (!Number.isInteger(adults) || !Number.isInteger(children) || adults < 1 || children < 0) return null;
  return { adults: Math.min(MAX_GUESTS_OF_KIND, adults), children: Math.min(MAX_GUESTS_OF_KIND, children) };
}

export interface DraftStay {
  checkIn: string | null;
  checkOut: string | null;
  /** `null` — состав не выбран гостем (не «1 взрослый») */
  party: Party | null;
}

/** Физический номер заявки; одинаковые категории — отдельные номера со своими гостями */
export interface DraftRoom {
  key: string;
  roomId: string;
  adults: number;
  children: number;
}

export type DraftStep = "rooms" | "guests";

export interface DraftState {
  stay: DraftStay;
  /** Номера заявки: категории в порядке каталога, внутри категории — в порядке добавления */
  rooms: DraftRoom[];
  step: DraftStep;
  /** Убранные номера с гостями, последний — в конце: ждут «Вернуть» */
  removed: DraftRoom[];
  nextKey: number;
}

export interface DraftCategory {
  id: string;
  capacity: number;
  /** Сколько номеров этой категории в отеле всего (от дат не зависит) */
  units: number;
}

/** Категории, заявленные раздельно от наличия: состав и вместимость на сайте не зависят от дат */
export type DraftAvailability =
  /** Дат нет — наличие не запрашивалось */
  | { status: "idle" }
  | { status: "loading" }
  | { status: "error" }
  /** Сервер не принял даты: прошлое, горизонт, срок */
  | { status: "rejected"; error: "invalid_dates" | "past_date" | "beyond_horizon" }
  /** Свободно номеров на весь срок по категориям. Нет записи — категории в продаже нет: 0 */
  | { status: "ready"; free: Readonly<Record<string, number>> };

export interface DraftContext {
  categories: readonly DraftCategory[];
  availability: DraftAvailability;
  /** `booking.maxRoomsPerRequest` */
  maxRooms: number;
}

// ───────────────────────── Начальное состояние и адрес ─────────────────────────

export function initialDraft(stay: DraftStay): DraftState {
  return { stay, rooms: [], step: "rooms", removed: [], nextKey: 1 };
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function isRealDate(value: string): boolean {
  if (!ISO_DATE.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

/**
 * Состав из параметров адреса — только явно переданный. Нужен валидный `adults` (1–3 цифры, не
 * меньше одного; больше предела обрезается): нет его, `0` или не число — состава нет, и `children`
 * без него состав не образует. Нет `children` при валидном `adults` — детей нет.
 */
export function partyFromParams(adults: string | null | undefined, children: string | null | undefined): Party | null {
  const count = (value: string | null | undefined) => (value != null && /^\d{1,3}$/.test(value) ? Number(value) : null);
  const adultsCount = count(adults);
  if (adultsCount === null) return null;
  return makeParty(adultsCount, count(children) ?? 0);
}

export type QueryValue = string | string[] | undefined;

export interface BookingQuery {
  stay: DraftStay;
  /** `room=<id>` как пришёл: подходит ли он категории в продаже, решает страница */
  roomId: string | null;
  /** `shortlist=a,b` — подборка из каталога (`lib/roomsShortlist.ts`); что в продаже, решает страница */
  shortlist: string[];
}

/**
 * Даты и гости из адреса. Не полная или нечитаемая пара дат — дат нет вовсе (как у ссылок
 * между страницами: «половина» дат ничего не описывает); даты в прошлом или за горизонтом
 * остаются как есть — страница покажет, почему их не принять. Гости — только явно переданный
 * состав (`partyFromParams`): без него `party` равен `null`, а не одному взрослому.
 */
export function parseBookingQuery(params: Record<string, QueryValue>): BookingQuery {
  const first = (key: string) => {
    const value = params[key];
    return Array.isArray(value) ? value[0] : value;
  };
  const checkIn = first("checkIn");
  const checkOut = first("checkOut");
  const datesOk = checkIn !== undefined && checkOut !== undefined && isRealDate(checkIn) && isRealDate(checkOut) && checkIn < checkOut;
  const room = first("room");

  return {
    stay: {
      checkIn: datesOk ? checkIn : null,
      checkOut: datesOk ? checkOut : null,
      party: partyFromParams(first("adults"), first("children")),
    },
    roomId: room && room.length <= 64 ? room : null,
    shortlist: parseShortlist(first("shortlist")),
  };
}

/**
 * Даты, гости и подборка в адрес `/booking` (без номеров: черновик живёт в странице). Гости — только
 * если состав выбран: без него параметров `adults`/`children` в адресе нет. Подборка дописывается
 * без кодирования запятых — `serializeShortlist` пропускает только безопасные `id`.
 */
export function bookingQueryString(stay: DraftStay, roomId?: string | null, shortlist: readonly string[] = []): string {
  const params = new URLSearchParams();
  if (stay.checkIn && stay.checkOut) {
    params.set("checkIn", stay.checkIn);
    params.set("checkOut", stay.checkOut);
  }
  if (stay.party) {
    params.set("adults", String(stay.party.adults));
    params.set("children", String(stay.party.children));
  }
  if (roomId) params.set("room", roomId);
  const picked = serializeShortlist(shortlist);
  const base = params.toString();
  // Без дат, состава и room базы нет — иначе адрес начался бы с «&»
  return picked ? `${base ? `${base}&` : ""}shortlist=${picked}` : base;
}

/**
 * Адрес входа в `/booking` из короткой формы: даты, при необходимости категория (`room=`) и подборка.
 * Короткая форма состава гостей не знает, поэтому гостей в адресе нет — `/booking` спросит их сам.
 */
export function bookingEntryHref(
  dates: Pick<DraftStay, "checkIn" | "checkOut">,
  roomId?: string | null,
  shortlist: readonly string[] = []
): string {
  const query = bookingQueryString({ ...dates, party: null }, roomId, shortlist);
  return query ? `/booking?${query}` : "/booking";
}

// ───────────────────────── Производные величины ─────────────────────────

/** Сколько гостей нужно разместить; `null` — состав не выбран, и числа нет */
export function guestsNeeded(stay: Pick<DraftStay, "party">): number | null {
  return stay.party ? stay.party.adults + stay.party.children : null;
}

export function countOf(rooms: readonly DraftRoom[], roomId: string): number {
  return rooms.reduce((sum, room) => sum + (room.roomId === roomId ? 1 : 0), 0);
}

function capacityOf(ctx: DraftContext, roomId: string): number {
  return ctx.categories.find((category) => category.id === roomId)?.capacity ?? 0;
}

/** Свободно номеров категории на даты; `null` — наличие ещё не известно */
export function freeOf(ctx: DraftContext, roomId: string): number | null {
  return ctx.availability.status === "ready" ? (ctx.availability.free[roomId] ?? 0) : null;
}

export interface CapacitySummary {
  rooms: number;
  /** Сумма вместимости выбранных номеров */
  capacity: number;
  /** Сколько гостей нужно разместить; `null` — состав не выбран */
  need: number | null;
  /** Сколько мест ещё не хватает, 0 — хватает; `null` — состава нет, сравнивать не с чем */
  missing: number | null;
}

export function capacitySummary(state: DraftState, ctx: DraftContext): CapacitySummary {
  const capacity = state.rooms.reduce((sum, room) => sum + capacityOf(ctx, room.roomId), 0);
  const need = guestsNeeded(state.stay);
  return { rooms: state.rooms.length, capacity, need, missing: need === null ? null : Math.max(0, need - capacity) };
}

/**
 * Группа не помещается в онлайн-заявку вовсе: гостей больше, чем вмещают `maxRooms` самых
 * вместительных номеров в продаже. От дат не зависит; гостю называется правило и контакт,
 * а не вычисленное число (решение от 4 октября). Состава нет (`need` — `null`) — сравнивать не
 * с чем: не превышает.
 */
export function exceedsOnlineLimit(ctx: DraftContext, need: number | null): boolean {
  if (need === null) return false;
  let left = ctx.maxRooms;
  let best = 0;
  // Берём номера самых вместительных категорий, каждой — не больше, чем в отеле всего
  for (const category of [...ctx.categories].sort((a, b) => b.capacity - a.capacity)) {
    const take = Math.min(left, category.units);
    best += take * category.capacity;
    left -= take;
  }
  return need > best;
}

// ───────────────────────── «+»: можно ли добавить номер ─────────────────────────

/** Причина, по которой номер категории добавить нельзя. Всегда показывается гостю рядом с «+» */
export type AddBlock =
  | { code: "no_dates" }
  | { code: "dates_rejected"; error: "invalid_dates" | "past_date" | "beyond_horizon" }
  | { code: "checking" }
  | { code: "check_failed" }
  | { code: "unknown_category" }
  /** На эти даты свободных номеров категории нет */
  | { code: "no_free" }
  /** Свободно `free`, и все уже выбраны */
  | { code: "free_limit"; free: number }
  | { code: "max_rooms"; max: number };

export function addBlock(state: DraftState, ctx: DraftContext, roomId: string): AddBlock | null {
  const { availability } = ctx;
  if (availability.status === "idle") return { code: "no_dates" };
  if (availability.status === "rejected") return { code: "dates_rejected", error: availability.error };
  if (availability.status === "error") return { code: "check_failed" };
  if (availability.status === "loading") return { code: "checking" };
  if (!ctx.categories.some((category) => category.id === roomId)) return { code: "unknown_category" };

  const free = availability.free[roomId] ?? 0;
  if (free <= 0) return { code: "no_free" };
  if (countOf(state.rooms, roomId) >= free) return { code: "free_limit", free };
  if (state.rooms.length >= ctx.maxRooms) return { code: "max_rooms", max: ctx.maxRooms };
  return null;
}

/** Можно ли добавить хоть какой-то номер — нужно, чтобы не обещать «добавьте ещё номер» впустую */
export function canAddAny(state: DraftState, ctx: DraftContext): boolean {
  return ctx.categories.some((category) => addBlock(state, ctx, category.id) === null);
}

/** Куда встаёт новый номер категории: после последнего номера этой же или более ранней категории */
function insertIndex(rooms: readonly DraftRoom[], categories: readonly DraftCategory[], roomId: string): number {
  const rank = (id: string) => {
    const index = categories.findIndex((category) => category.id === id);
    return index === -1 ? categories.length : index;
  };
  const target = rank(roomId);
  let at = 0;
  rooms.forEach((room, index) => {
    if (rank(room.roomId) <= target) at = index + 1;
  });
  return at;
}

// ───────────────────────── Проблемы шага 1 («Номера») ─────────────────────────

export type RoomsIssue =
  | { code: "no_dates" }
  | { code: "dates_rejected"; error: "invalid_dates" | "past_date" | "beyond_horizon" }
  | { code: "checking" }
  | { code: "check_failed" }
  | { code: "no_rooms" }
  /** Номеров в заявке больше предела: бывает после «Вернуть» или правки конфига */
  | { code: "too_many_rooms"; count: number; max: number }
  /** Выбрано больше, чем теперь свободно (после смены дат) */
  | { code: "over_free"; roomId: string; selected: number; free: number }
  /** Номера выбраны, а состав гостей — нет: дальше идти нельзя, пока гость его не укажет */
  | { code: "no_guests" }
  /** Взрослых меньше, чем номеров: в каждом номере нужен взрослый */
  | { code: "few_adults"; adults: number; rooms: number }
  | { code: "capacity_short"; missing: number; capacity: number; need: number };

/**
 * Что мешает пройти от выбора номеров к гостям. Пусто — можно. Порядок — порядок, в котором
 * проблемы показываются: сначала то, без чего остальное не проверить (даты, наличие).
 */
export function roomsIssues(state: DraftState, ctx: DraftContext): RoomsIssue[] {
  const { availability } = ctx;
  if (availability.status === "idle") return [{ code: "no_dates" }];
  if (availability.status === "rejected") return [{ code: "dates_rejected", error: availability.error }];
  if (availability.status === "error") return [{ code: "check_failed" }];
  if (availability.status === "loading") return [{ code: "checking" }];

  const issues: RoomsIssue[] = [];
  if (state.rooms.length === 0) issues.push({ code: "no_rooms" });
  if (state.rooms.length > ctx.maxRooms) {
    issues.push({ code: "too_many_rooms", count: state.rooms.length, max: ctx.maxRooms });
  }

  for (const category of ctx.categories) {
    const selected = countOf(state.rooms, category.id);
    const free = availability.free[category.id] ?? 0;
    if (selected > free) issues.push({ code: "over_free", roomId: category.id, selected, free });
  }
  // Категория, которой больше нет в продаже, а номер в черновике остался
  for (const room of state.rooms) {
    if (!ctx.categories.some((category) => category.id === room.roomId)) {
      issues.push({ code: "over_free", roomId: room.roomId, selected: countOf(state.rooms, room.roomId), free: 0 });
      break;
    }
  }

  if (state.rooms.length > 0) {
    const { party } = state.stay;
    if (!party) {
      // Состава нет — вместимость и взрослых считать не из чего; выдумывать «одного взрослого» нельзя
      issues.push({ code: "no_guests" });
    } else {
      if (party.adults < state.rooms.length * MIN_ADULTS_PER_ROOM) {
        issues.push({ code: "few_adults", adults: party.adults, rooms: state.rooms.length });
      }
      const summary = capacitySummary(state, ctx);
      if (summary.missing !== null && summary.missing > 0 && summary.need !== null) {
        issues.push({ code: "capacity_short", missing: summary.missing, capacity: summary.capacity, need: summary.need });
      }
    }
  }
  return issues;
}

// ───────────────────────── Шаг 2 («Гости») ─────────────────────────

export interface Distribution {
  /** Сколько взрослых и детей распределено по номерам */
  adults: number;
  children: number;
  /** Сколько ещё осталось распределить; отрицательное — распределено больше, чем гостей */
  remainingAdults: number;
  remainingChildren: number;
}

/**
 * Остаток считается от состава заявки. Без состава (`party` равен `null`) распределять нечего:
 * остаток — минус уже распределённые; шаг «Гости» без состава не открывается (`no_guests`), а
 * `guestsIssues` и `guestAddBlock` называют это отдельно.
 */
export function distribution(state: DraftState): Distribution {
  const adults = state.rooms.reduce((sum, room) => sum + room.adults, 0);
  const children = state.rooms.reduce((sum, room) => sum + room.children, 0);
  return {
    adults,
    children,
    remainingAdults: (state.stay.party?.adults ?? 0) - adults,
    remainingChildren: (state.stay.party?.children ?? 0) - children,
  };
}

export type GuestsIssue =
  /** Распределено не столько, сколько гостей: у каждого вида своя разница */
  | { code: "remaining"; adults: number; children: number }
  | { code: "room_no_adult"; key: string }
  | { code: "room_over_capacity"; key: string; capacity: number };

export function guestsIssues(state: DraftState, ctx: DraftContext): GuestsIssue[] {
  // Нет состава — распределять нечего; причина называется в `roomsIssues` (`no_guests`)
  if (!state.stay.party) return [];
  const issues: GuestsIssue[] = [];
  const left = distribution(state);
  if (left.remainingAdults !== 0 || left.remainingChildren !== 0) {
    issues.push({ code: "remaining", adults: left.remainingAdults, children: left.remainingChildren });
  }
  for (const room of state.rooms) {
    if (room.adults < MIN_ADULTS_PER_ROOM) issues.push({ code: "room_no_adult", key: room.key });
    const capacity = capacityOf(ctx, room.roomId);
    if (room.adults + room.children > capacity) {
      issues.push({ code: "room_over_capacity", key: room.key, capacity });
    }
  }
  return issues;
}

/** Причина, по которой гостя в номер добавить нельзя */
export type GuestAddBlock =
  /** Состав гостей не выбран — добавлять в номер некого */
  | { code: "no_party" }
  | { code: "all_distributed"; kind: "adults" | "children" }
  | { code: "room_full"; capacity: number }
  | { code: "technical_limit" };

export function guestAddBlock(
  state: DraftState,
  ctx: DraftContext,
  key: string,
  kind: "adults" | "children"
): GuestAddBlock | null {
  const room = state.rooms.find((candidate) => candidate.key === key);
  if (!room) return { code: "room_full", capacity: 0 };
  if (!state.stay.party) return { code: "no_party" };
  const left = distribution(state);
  const remaining = kind === "adults" ? left.remainingAdults : left.remainingChildren;
  if (remaining <= 0) return { code: "all_distributed", kind };
  const capacity = capacityOf(ctx, room.roomId);
  if (room.adults + room.children >= capacity) return { code: "room_full", capacity };
  if (room[kind] >= MAX_GUESTS_OF_KIND) return { code: "technical_limit" };
  return null;
}

/** Можно ли перейти от шага «Гости» дальше (шаг 3 — этап 4б): всё выбрано и всё распределено */
export function canProceedFromGuests(state: DraftState, ctx: DraftContext): boolean {
  return roomsIssues(state, ctx).length === 0 && guestsIssues(state, ctx).length === 0;
}

// ───────────────────────── Редьюсер ─────────────────────────

export type DraftAction =
  | { type: "addRoom"; roomId: string; ctx: DraftContext }
  /** Убирает последний номер категории; номер с гостями ложится в `removed` */
  | { type: "removeRoom"; roomId: string }
  | { type: "restoreRoom"; ctx: DraftContext }
  | { type: "dismissRemoved" }
  /** Новые даты и состав (может быть `null`): ничего больше не меняет — ни номера, ни их гостей */
  | { type: "setStay"; stay: DraftStay }
  | { type: "goToGuests"; ctx: DraftContext }
  | { type: "goToRooms" }
  | { type: "changeGuests"; key: string; kind: "adults" | "children"; delta: 1 | -1; ctx: DraftContext };

function hasGuests(room: DraftRoom): boolean {
  return room.adults + room.children > 0;
}

export function draftReducer(state: DraftState, action: DraftAction): DraftState {
  switch (action.type) {
    case "addRoom": {
      if (addBlock(state, action.ctx, action.roomId)) return state;
      const room: DraftRoom = { key: `r${state.nextKey}`, roomId: action.roomId, adults: 0, children: 0 };
      const rooms = [...state.rooms];
      rooms.splice(insertIndex(rooms, action.ctx.categories, action.roomId), 0, room);
      return { ...state, rooms, nextKey: state.nextKey + 1 };
    }

    case "removeRoom": {
      const index = state.rooms.findLastIndex((room) => room.roomId === action.roomId);
      if (index === -1) return state;
      const [gone] = state.rooms.slice(index, index + 1);
      const rooms = state.rooms.filter((_, i) => i !== index);
      // Пустой номер ничего не уносит; с гостями — можно вернуть
      const removed = hasGuests(gone) ? [...state.removed, gone].slice(-REMOVED_MEMORY) : state.removed;
      return { ...state, rooms, removed };
    }

    case "restoreRoom": {
      const room = state.removed.at(-1);
      if (!room || restoreBlock(state, action.ctx)) return state;
      const rooms = [...state.rooms];
      rooms.splice(insertIndex(rooms, action.ctx.categories, room.roomId), 0, room);
      return { ...state, rooms, removed: state.removed.slice(0, -1) };
    }

    case "dismissRemoved":
      return state.removed.length === 0 ? state : { ...state, removed: [] };

    case "setStay":
      return { ...state, stay: action.stay };

    case "goToGuests": {
      const { party } = state.stay;
      if (!party || roomsIssues(state, action.ctx).length > 0) return state;
      // Ровно один номер: все гости в нём — распределять нечего. Состав единственного номера
      // определяется итогами, поэтому записать их туда ничего не теряет
      const rooms =
        state.rooms.length === 1
          ? state.rooms.map((room) => ({ ...room, adults: party.adults, children: party.children }))
          : state.rooms;
      return { ...state, rooms, step: "guests" };
    }

    case "goToRooms":
      return state.step === "rooms" ? state : { ...state, step: "rooms" };

    case "changeGuests": {
      const room = state.rooms.find((candidate) => candidate.key === action.key);
      if (!room) return state;
      if (action.delta === 1 && guestAddBlock(state, action.ctx, action.key, action.kind)) return state;
      if (action.delta === -1 && room[action.kind] <= 0) return state;
      const rooms = state.rooms.map((candidate) =>
        candidate.key === action.key ? { ...candidate, [action.kind]: candidate[action.kind] + action.delta } : candidate
      );
      return { ...state, rooms };
    }
  }
}

/** Почему последний убранный номер сейчас не вернуть: то же правило, что у «+» его категории */
export function restoreBlock(state: DraftState, ctx: DraftContext): AddBlock | null {
  const room = state.removed.at(-1);
  return room ? addBlock(state, ctx, room.roomId) : null;
}
