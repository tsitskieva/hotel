import { validateSearch } from "@/components/booking/searchValidation";
import {
  addBlock,
  bookingEntryHref,
  bookingQueryString,
  canAddAny,
  canProceedFromGuests,
  capacitySummary,
  distribution,
  draftReducer,
  exceedsOnlineLimit,
  guestAddBlock,
  guestsIssues,
  guestsNeeded,
  everythingBusy,
  initialDraft,
  partyWithoutChildren,
  makeParty,
  parseBookingQuery,
  roomsIssues,
  contactIssues,
  contactsReady,
  effectiveStep,
  servicesLostWithRoom,
  placementBannerVisible,
  placementReady,
  placementStatus,
  largestRoomCapacity,
  type DraftAction,
  type DraftAvailability,
  type DraftContext,
  type DraftState,
  type DraftStay,
} from "@/lib/bookingDraft";
import { roomBlockReason, searchOutcome, outcomeHeading, freeAlternatives, freeSmallCapacity } from "@/components/booking/roomReasons";
import { parseStoredDraft, serializeDraft } from "@/lib/bookingDraftStorage";
import { draftTotals, serviceSummaryLines, type BookingService } from "@/lib/bookingFlowTotals";
import { groupFormServices, lowestPrice, splitFormServices } from "@/lib/bookingFormServices";
import { groupSummaryLabel, serviceCalcLabel, serviceLineDetail, servicePriceParts } from "@/components/booking-flow/flowTexts";
import { requestServicesToFirstRoom } from "@/lib/requestServices";
import { suggestRooms } from "@/lib/bookingSuggestion";
import { stayQuery, withStay } from "@/components/booking/stayParams";
import type { AvailabilityState } from "@/components/booking/useRoomAvailability";
import { calculateRoomTotal, calculateTotal } from "@/lib/pricing";
import { nearestStaysQuerySchema } from "@/lib/validation";
import type { ResolvedRoom } from "@/types";
import {
  MAX_SHORTLIST,
  orderByShortlist,
  parseShortlist,
  serializeShortlist,
  toggleShortlist,
} from "@/lib/roomsShortlist";

/**
 * Проверка правил черновика заявки на странице `/booking` (задача 11, этап 4а): модуль
 * `lib/bookingDraft.ts` без React, базы и сети.
 *
 *   npm run check:booking-draft
 *
 * Каждая клетка называет правило из плана: нет автоподбора; «+» блокируется всегда с причиной;
 * предел 5 номеров и свободный остаток; вместимость и «не хватает мест»; взрослый в каждом
 * номере; один номер заполняется сам, только если все помещаются; убранный номер отдаёт гостей в
 * неразмещённые; смена гостей снимает лишних с последних номеров, смена дат номера не трогает; номера
 * идут в порядке добавления; подбор варианта; порядок проверок шага 1; адрес читается строго; подборка
 * из каталога переживает адрес и не трогает счётчики. Состав гостей — `Party | null`: `null`
 * («не выбран») не превращается в «1 взрослый» ни в адресе, ни в правилах; без него наличие по датам
 * работает, а вместимость, `few_adults` и `capacity_short` не считаются (разделы 12–15).
 * Любой провал — код 1.
 */

const CATEGORIES = [
  { id: "standard", capacity: 2, units: 5 },
  { id: "panorama", capacity: 2, units: 3 },
  { id: "lux", capacity: 3, units: 2 },
] as const;

const STAY: DraftStay = { checkIn: "2026-11-10", checkOut: "2026-11-13", party: { adults: 2, children: 0 } };

function ready(free: Record<string, number>): DraftAvailability {
  return { status: "ready", free };
}

function ctxOf(availability: DraftAvailability, maxRooms = 5): DraftContext {
  return { categories: CATEGORIES, availability, maxRooms };
}

const FREE = ready({ standard: 5, panorama: 3, lux: 2 });

/** Одинаковые списки строк — по порядку */
function same(actual: readonly string[], expected: readonly string[]): boolean {
  return actual.length === expected.length && actual.every((value, index) => value === expected[index]);
}

let failures = 0;
let total = 0;

function check(name: string, ok: boolean, detail?: unknown) {
  total += 1;
  if (ok) return;
  failures += 1;
  console.error(`ПРОВАЛ: ${name}${detail === undefined ? "" : ` — ${JSON.stringify(detail)}`}`);
}

function run(state: DraftState, ...actions: DraftAction[]): DraftState {
  return actions.reduce(draftReducer, state);
}

const add = (roomId: string, ctx: DraftContext): DraftAction => ({ type: "addRoom", roomId, ctx });
const inc = (key: string, kind: "adults" | "children"): DraftAction => ({ type: "changeGuests", key, kind, delta: 1, ctx: ctxOf(FREE) });
const ids = (state: DraftState) => state.rooms.map((room) => room.roomId);
/** Все номера без гостей — чтобы проверять ручное распределение с нуля (при двух и больше номерах оно и так ручное) */
const blank = (state: DraftState): DraftState =>
  run(state, { type: "restore", state: { ...state, rooms: state.rooms.map((room) => ({ ...room, adults: 0, children: 0 })) }, ctx: ctxOf(FREE) });

// ── 1. «+»: у каждой блокировки своя причина, а не молчание ──────────────────────────────────

{
  const ctx = ctxOf(FREE);
  const empty = initialDraft({ ...STAY, party: { adults: 4, children: 0 } });
  check("свободная категория добавляется", addBlock(empty, ctx, "standard") === null);

  check("нет дат — номер выбрать можно, причины нет", addBlock(empty, ctxOf({ status: "idle" }), "standard") === null);
  const noDates = run(initialDraft({ checkIn: null, checkOut: null, party: { adults: 2, children: 0 } }), add("standard", ctxOf({ status: "idle" })));
  check("выбран без дат: номер в заявке, гости в нём, дальше нельзя (no_dates)", noDates.rooms.length === 1 && noDates.rooms[0].adults === 2 && placementStatus(noDates, ctxOf({ status: "idle" })).code === "no_dates");
  check("выбран без дат, а на даты занято: конфликт виден после проверки наличия", placementStatus(noDates, ctxOf(ready({ standard: 0, panorama: 3, lux: 2 }))).code === "over_free");
  check("идёт проверка — причина checking", addBlock(empty, ctxOf({ status: "loading" }), "standard")?.code === "checking");
  check("проверка упала — причина check_failed", addBlock(empty, ctxOf({ status: "error" }), "standard")?.code === "check_failed");
  check(
    "даты не приняты — причина dates_rejected",
    addBlock(empty, ctxOf({ status: "rejected", error: "past_date" }), "standard")?.code === "dates_rejected"
  );
  check("категории нет — причина unknown_category", addBlock(empty, ctx, "ghost")?.code === "unknown_category");

  check("свободно 0 — no_free", addBlock(empty, ctxOf(ready({ standard: 0, panorama: 3, lux: 2 })), "standard")?.code === "no_free");
  check("нет записи наличия — как 0", addBlock(empty, ctxOf(ready({ panorama: 3 })), "standard")?.code === "no_free");

  // Свободный остаток: люкса 2 — третий добавить нельзя, и причина называет число
  const twoLux = run(empty, add("lux", ctx), add("lux", ctx));
  const block = addBlock(twoLux, ctx, "lux");
  check("свободный остаток: третий люкс — free_limit 2", block?.code === "free_limit" && block.free === 2, block);
  check("при добавлении сверх остатка редьюсер не меняет состояние", run(twoLux, add("lux", ctx)) === twoLux);
  check("другую категорию при этом добавить можно", addBlock(twoLux, ctx, "standard") === null);
  check("без состава гостей добавить нельзя — no_guests", addBlock(initialDraft({ ...STAY, party: null }), ctx, "standard")?.code === "no_guests");
}

// ── 2. Лимит 5 номеров ───────────────────────────────────────────────────────────────────────

{
  const ctx = ctxOf(ready({ standard: 9, panorama: 9, lux: 9 }));
  let state = initialDraft({ ...STAY, party: { adults: 6, children: 0 } });
  for (let i = 0; i < 5; i += 1) state = run(state, add("standard", ctx));
  check("пять номеров набираются", state.rooms.length === 5);
  const block = addBlock(state, ctx, "standard");
  check("шестой — max_rooms с числом 5", block?.code === "max_rooms" && block.max === 5, block);
  check("предел действует и на другие категории", addBlock(state, ctx, "lux")?.code === "max_rooms");
  check("редьюсер не добавляет шестой", run(state, add("lux", ctx)) === state);
  check("после «−» снова можно", addBlock(run(state, { type: "removeRoom", roomId: "standard", ctx: ctxOf(FREE) }), ctx, "lux") === null);

  // Общий лимит по взрослым: номеров не больше, чем взрослых, — для всех категорий сразу
  const oneAdult = run(initialDraft({ ...STAY, party: { adults: 1, children: 0 } }), add("standard", ctx));
  check("один взрослый и один номер — второй из другой категории нельзя", addBlock(oneAdult, ctx, "lux")?.code === "adults_limit" && addBlock(oneAdult, ctx, "standard")?.code === "adults_limit");
  check("редьюсер тоже не добавляет сверх взрослых", run(oneAdult, add("lux", ctx)) === oneAdult);
  const twoAdults = run(oneAdult, { type: "setStay", stay: { ...oneAdult.stay, party: { adults: 2, children: 0 } }, ctx: ctxOf(FREE) });
  check("добавили взрослого — второй номер можно", addBlock(twoAdults, ctx, "lux") === null);
  // Взрослых стало меньше, чем номеров: выбор не удаляется, назван конфликт, уменьшение доступно
  const conflict = run(run(twoAdults, add("lux", ctx)), { type: "setStay", stay: { ...oneAdult.stay, party: { adults: 1, children: 0 } }, ctx: ctxOf(FREE) });
  check("взрослых уменьшили — оба номера на месте", conflict.rooms.length === 2);
  check("конфликт few_adults назван и переход закрыт", roomsIssues(conflict, ctx).some((i) => i.code === "few_adults") && run(conflict, { type: "goTo", step: "extras", ctx }).step === "placement");
  check("убрать номер можно", run(conflict, { type: "removeRoom", roomId: "lux", ctx: ctxOf(FREE) }).rooms.length === 1);

  // Остаток категории объясняется раньше общего предела: «свободно 1» точнее, чем «до 5»
  const tight = ctxOf(ready({ standard: 1, panorama: 9, lux: 9 }));
  let full = initialDraft({ ...STAY, party: { adults: 6, children: 0 } });
  full = run(full, add("standard", tight));
  for (let i = 0; i < 4; i += 1) full = run(full, add("panorama", tight));
  check("при пределе и исчерпанной категории — причина по категории", addBlock(full, tight, "standard")?.code === "free_limit");
}

// ── 3. Вместимость выбранных номеров ─────────────────────────────────────────────────────────

{
  const ctx = ctxOf(FREE);
  const group = { ...STAY, party: { adults: 4, children: 3 } }; // 7 гостей
  let state = initialDraft(group);
  check("без номеров: не хватает всех мест", capacitySummary(state, ctx).missing === 7);
  check("без номеров — проблема no_rooms", roomsIssues(state, ctx).some((i) => i.code === "no_rooms"));

  state = run(state, add("standard", ctx), add("standard", ctx), add("lux", ctx)); // 2+2+3 = 7
  const summary = capacitySummary(state, ctx);
  check("вместимость 7 при 7 гостях хватает", summary.capacity === 7 && summary.missing === 0, summary);
  check("хватает — шаг 1 открыт", roomsIssues(state, ctx).length === 0, roomsIssues(state, ctx));

  const short = run(initialDraft(group), add("standard", ctx), add("standard", ctx)); // 4 места на 7
  const shortIssue = roomsIssues(short, ctx).find((i) => i.code === "capacity_short");
  check("не хватает: названо сколько мест нужно", shortIssue?.code === "capacity_short" && shortIssue.missing === 3, shortIssue);
  check("не хватает — переход закрыт", run(short, { type: "goTo", step: "extras", ctx }).step === "placement");
}

// ── 4. Группа больше одного номера и больше онлайн-предела ────────────────────────────────────

{
  const ctx = ctxOf(FREE);
  // Пять самых вместительных номеров: люкс ×2 (по 3) и три номера по 2 = 12 мест
  check("группа 7 помещается в онлайн-заявку", !exceedsOnlineLimit(ctx, 7));
  check("группа 12 — ровно пять лучших номеров, ещё помещается", !exceedsOnlineLimit(ctx, 12));
  check("группа 13 не помещается в 5 номеров", exceedsOnlineLimit(ctx, 13));
  check("категория берётся не больше, чем номеров в отеле (люксов всего 2)", exceedsOnlineLimit(ctx, 13) && !exceedsOnlineLimit(ctx, 12));
  check("предел считается по самым вместительным, а не по порядку", exceedsOnlineLimit(ctxOf(FREE, 1), 4));
  check("один номер: самый вместительный (3)", !exceedsOnlineLimit(ctxOf(FREE, 1), 3));
}

// ── 5. Взрослый в каждом номере ──────────────────────────────────────────────────────────────

{
  const ctx = ctxOf(FREE);
  const twoAdults = { ...STAY, party: { adults: 2, children: 1 } }; // 3 гостя
  // Два номера при двух взрослых, затем взрослых стало один: «+» закрыт заранее, а уже выбранное остаётся конфликтом
  const state = run(initialDraft(twoAdults), add("standard", ctx), add("standard", ctx), { type: "setStay", stay: { ...STAY, party: { adults: 1, children: 2 } }, ctx: ctxOf(FREE) });
  const issue = roomsIssues(state, ctx).find((i) => i.code === "few_adults");
  check("взрослых меньше номеров — few_adults", issue?.code === "few_adults" && issue.adults === 1 && issue.rooms === 2, issue);
  check("и вперёд не пройти", run(state, { type: "goTo", step: "extras", ctx }).step === "placement");
  check("«+» объяснён причиной adults_limit", addBlock(state, ctx, "panorama")?.code === "adults_limit");
  check("один номер на одного взрослого — можно", roomsIssues(run(initialDraft({ ...STAY, party: { adults: 1, children: 2 } }), add("lux", ctx)), ctx).length === 0);
}

// ── 6. Распределение: один номер — все гости в нём, два и больше — вручную ────────────────────

{
  const ctx = ctxOf(FREE);
  const stay = { ...STAY, party: { adults: 2, children: 1 } };

  const single = run(initialDraft(stay), add("lux", ctx));
  check("один номер: все гости в нём автоматически", single.rooms[0].adults === 2 && single.rooms[0].children === 1, single.rooms);
  check("один номер: распределено, можно дальше", canProceedFromGuests(single, ctx) && run(single, { type: "goTo", step: "extras", ctx }).step === "extras", guestsIssues(single, ctx));
  check("один номер: счётчики руками не меняются", run(single, inc(single.rooms[0].key, "adults")) === single);
  const tight = run(initialDraft(stay), add("standard", ctx)); // 3 гостя в двухместном
  check("один номер: вместимости не хватает — конфликт и переход закрыт", roomsIssues(tight, ctx).some((i) => i.code === "capacity_short") && run(tight, { type: "goTo", step: "extras", ctx }).step === "placement");
  check("состав изменился — гости единственного номера следуют за ним", run(single, { type: "setStay", stay: { ...stay, party: { adults: 1, children: 0 } }, ctx: ctxOf(FREE) }).rooms[0].adults === 1);

  // 1 → 2: размещённые остаются, новый номер пустой
  const two = run(single, add("standard", ctx)); // standard встаёт перед lux
  const std = two.rooms.find((room) => room.roomId === "standard")!;
  const lux = two.rooms.find((room) => room.roomId === "lux")!;
  check("1→2: уже размещённые гости сохранены", lux.adults === 2 && lux.children === 1);
  check("1→2: новый номер пустой", std.adults === 0 && std.children === 0);
  check("1→2: распределение ручное — пока нет взрослого в новом номере, дальше нельзя", !canProceedFromGuests(two, ctx));
  // 2 → 1: весь состав оставшемуся
  const back = run(two, { type: "removeRoom", roomId: "standard", ctx: ctxOf(FREE) });
  check("2→1: оставшийся номер получает весь состав", back.rooms.length === 1 && back.rooms[0].adults === 2 && back.rooms[0].children === 1);
  const backTight = run(run(initialDraft(stay), add("lux", ctx), add("standard", ctx)), { type: "removeRoom", roomId: "lux", ctx: ctxOf(FREE) });
  check("2→1: вместимости не хватает — конфликт, в номере не больше мест", backTight.rooms[0].roomId === "standard" && backTight.rooms[0].adults + backTight.rooms[0].children <= 2 && roomsIssues(backTight, ctx).some((i) => i.code === "capacity_short"));

  let multi = blank(run(initialDraft(stay), add("standard", ctx), add("standard", ctx)));
  check("два номера: пустые", multi.rooms.every((room) => room.adults === 0 && room.children === 0));
  const left = distribution(multi);
  check("два номера: осталось 2 взрослых и 1 ребёнок", left.remainingAdults === 2 && left.remainingChildren === 1, left);
  check("пока не распределено — дальше нельзя", !canProceedFromGuests(multi, ctx));

  const [a, b] = multi.rooms.map((room) => room.key);
  multi = run(multi, inc(a, "adults"), inc(b, "adults"), inc(a, "children"));
  check("распределено точно — можно дальше", canProceedFromGuests(multi, ctx), guestsIssues(multi, ctx));

  // Вместимость номера нельзя превысить (standard: 2) — причина названа
  const full = multi.rooms.find((room) => room.key === a)!;
  check("номер заполнен: 1 взрослый + 1 ребёнок = 2", full.adults + full.children === 2);
  const roomFull = guestAddBlock(multi, ctx, a, "adults");
  check("«+» взрослого блокируется: нечего распределять (все 2 уже стоят)", roomFull?.code === "all_distributed", roomFull);
  check("редьюсер не превышает итог", run(multi, inc(a, "adults")) === multi);

  // Вместимость: больше гостей, чем мест в номере, не поставить даже когда остаток есть
  const crowd = blank(run(initialDraft({ ...STAY, party: { adults: 3, children: 0 } }), add("standard", ctx), add("lux", ctx)));
  const standardKey = crowd.rooms.find((room) => room.roomId === "standard")!.key;
  let filled = run(crowd, inc(standardKey, "adults"), inc(standardKey, "adults"));
  const capBlock = guestAddBlock(filled, ctx, standardKey, "adults");
  check("в двухместный нельзя третьего: room_full или all_distributed", capBlock !== null, capBlock);
  filled = run(filled, inc(standardKey, "adults"));
  check("вместимость не превышена", filled.rooms.find((room) => room.key === standardKey)!.adults === 2);
  check("осталось распределить 1 взрослого", distribution(filled).remainingAdults === 1);

  // Взрослый в номере: ребёнок в номере без взрослого — проблема, дальше нельзя
  const lone = blank(run(initialDraft({ ...STAY, party: { adults: 2, children: 1 } }), add("standard", ctx), add("standard", ctx)));
  const [x, y] = lone.rooms.map((room) => room.key);
  const noAdult = run(lone, inc(x, "adults"), inc(x, "adults"), inc(y, "children"));
  check("номер без взрослого помечен", guestsIssues(noAdult, ctx).some((i) => i.code === "room_no_adult" && i.key === y), guestsIssues(noAdult, ctx));
  check("и распределение с таким номером дальше не пускает", !canProceedFromGuests(noAdult, ctx));

  // «−» ниже нуля нет
  check("минус на нуле — без изменений", run(lone, { type: "changeGuests", key: x, kind: "adults", delta: -1, ctx }) === lone);
}

// ── 7. Убрать номер: его гости становятся неразмещёнными ──────────────────────────────────────

{
  const ctx = ctxOf(FREE);
  const stay = { ...STAY, party: { adults: 3, children: 0 } };
  let state = run(initialDraft(stay), add("standard", ctx), add("standard", ctx), add("standard", ctx));
  const [a, b, c] = state.rooms.map((room) => room.key);
  state = run(state, inc(a, "adults"), inc(b, "adults"), inc(c, "adults"));
  check("все размещены", placementReady(state, ctx));

  const afterRemove = run(state, { type: "removeRoom", roomId: "standard", key: b, ctx });
  check("убран именно этот номер, остальные с гостями", afterRemove.rooms.length === 2 && afterRemove.rooms[0].key === a && afterRemove.rooms[1].key === c && afterRemove.rooms[1].adults === 1);
  check("гость убранного номера — неразмещённый, общее число не изменилось", distribution(afterRemove).remainingAdults === 1 && afterRemove.stay.party?.adults === 3);
  check("«−» без ключа убирает последний номер категории", run(state, { type: "removeRoom", roomId: "standard", ctx }).rooms.at(-1)?.key === b);
  check("убрать, чего нет — без изменений", run(initialDraft(stay), { type: "removeRoom", roomId: "lux", ctx }).rooms.length === 0);

  // Остался один номер, и все помещаются — снова все в нём
  const two = { ...STAY, party: { adults: 2, children: 0 } };
  const pair = run(initialDraft(two), add("standard", ctx), add("lux", ctx));
  const back = run(pair, { type: "removeRoom", roomId: "lux", ctx });
  check("остался один номер и все помещаются — все в нём", back.rooms.length === 1 && back.rooms[0].adults === 2 && placementReady(back, ctx));
  check("единственный номер можно убрать: заявка пуста", run(back, { type: "removeRoom", roomId: "standard", ctx }).rooms.length === 0);
}

// ── 8. Порядок номеров: по добавлению — это и есть сквозная нумерация ───────────────────────

{
  const ctx = ctxOf(FREE);
  const state = run(initialDraft({ ...STAY, party: { adults: 4, children: 0 } }), add("lux", ctx), add("standard", ctx), add("lux", ctx), add("standard", ctx));
  check("номера идут в порядке добавления", ids(state).join() === "lux,standard,lux,standard", ids(state));
}

// ── 9. Смена гостей снимает лишних с последних номеров, смена дат номера не трогает ──────────────────────────────────────────────

{
  const ctx = ctxOf(FREE);
  let state = blank(run(initialDraft({ ...STAY, party: { adults: 3, children: 1 } }), add("standard", ctx), add("lux", ctx)));
  const [a, b] = state.rooms.map((room) => room.key);
  state = run(
    state,
    { type: "changeGuests", key: a, kind: "adults", delta: 1, ctx },
    { type: "changeGuests", key: b, kind: "adults", delta: 1, ctx },
    { type: "changeGuests", key: b, kind: "adults", delta: 1, ctx },
    { type: "changeGuests", key: b, kind: "children", delta: 1, ctx }
  );
  check("исходное распределение верно", canProceedFromGuests(state, ctx), guestsIssues(state, ctx));

  // Гостей стало меньше: лишние сняты с последних номеров, в первом всё как было
  const fewer = run(state, { type: "setStay", stay: { ...state.stay, party: { adults: 2, children: 1 } }, ctx: ctxOf(FREE) });
  check("лишний взрослый снят с последнего номера", fewer.rooms[0].adults === 1 && fewer.rooms[1].adults === 1 && fewer.rooms[1].children === 1, fewer.rooms);
  check("лишних не осталось, можно дальше", canProceedFromGuests(fewer, ctx), guestsIssues(fewer, ctx));
  const onlyOne = run(state, { type: "setStay", stay: { ...state.stay, party: { adults: 1, children: 0 } }, ctx: ctxOf(FREE) });
  check("снимаются сначала с последних: первый номер сохраняет гостя", onlyOne.rooms[0].adults === 1 && onlyOne.rooms[1].adults === 0 && onlyOne.rooms[1].children === 0, onlyOne.rooms);
  check("взрослых меньше номеров: номер пустой называется", placementStatus(onlyOne, ctx).code === "room_problem", placementStatus(onlyOne, ctx));

  // Гостей стало больше: осталось распределить
  const more = run(state, { type: "setStay", stay: { ...state.stay, party: { adults: 3, children: 3 } }, ctx: ctxOf(FREE) });
  const rest = guestsIssues(more, ctx).find((i) => i.code === "remaining");
  check("больше гостей — осталось 2 ребёнка", rest?.code === "remaining" && rest.children === 2, rest);

  // Гостей стало больше вместимости выбранных номеров: на шаге 1 это «не хватает мест»
  const crowd = run(state, { type: "setStay", stay: { ...state.stay, party: { adults: 5, children: 2 } }, ctx: ctxOf(FREE) });
  check("после роста группы названа нехватка мест", roomsIssues(crowd, ctx).some((i) => i.code === "capacity_short"), roomsIssues(crowd, ctx));
  check("категории при этом не заменены", ids(crowd).join() === "standard,lux");

  // Даты: свободного стало меньше, чем выбрано — категория помечена, выбор цел
  const fewFree = ctxOf(ready({ standard: 0, panorama: 3, lux: 2 }));
  const over = roomsIssues(state, fewFree).find((i) => i.code === "over_free");
  check("после смены дат категория без остатка помечена", over?.code === "over_free" && over.roomId === "standard" && over.free === 0, over);
  check("и пройти дальше с ней нельзя", !canProceedFromGuests(state, fewFree));
  check("выбор в черновике при этом цел", state.rooms.length === 2);

  const newDates = run(state, { type: "setStay", stay: { ...state.stay, checkIn: "2026-12-01", checkOut: "2026-12-04" }, ctx: ctxOf(FREE) });
  check("смена дат не меняет номера и гостей", same(newDates.rooms.map((room) => JSON.stringify(room)), state.rooms.map((room) => JSON.stringify(room))));
  check("и шаг не меняется сам", newDates.step === state.step);

  // Наличие снова неизвестно: пока идёт проверка, пройти нельзя — но номера целы
  check("пока проверяется наличие — переход закрыт", roomsIssues(state, ctxOf({ status: "loading" })).some((i) => i.code === "checking"));
  check("«+» без категории в списке — не добавляет", addBlock(state, ctx, "ghost")?.code === "unknown_category");

  // Категория пропала из продажи, номер остался
  const gone: DraftContext = { categories: CATEGORIES.filter((c) => c.id !== "standard"), availability: ready({ panorama: 3, lux: 2 }), maxRooms: 5 };
  check("снятая с продажи категория в черновике помечена", roomsIssues(state, gone).some((i) => i.code === "over_free" && i.roomId === "standard"));

  check("canAddAny: есть куда добавить", canAddAny(state, ctx));
  const nothing = ctxOf(ready({ standard: 0, panorama: 0, lux: 0 }));
  check("canAddAny: везде занято — нельзя", !canAddAny(initialDraft(STAY), nothing));
}

// ── 10. Адрес ───────────────────────────────────────────────────────────────────────────────

{
  const full = parseBookingQuery({ checkIn: "2026-11-10", checkOut: "2026-11-13", adults: "3", children: "2", room: "lux" });
  check("полный адрес читается", full.stay.checkIn === "2026-11-10" && full.stay.checkOut === "2026-11-13" && same([String(full.stay.party?.adults), String(full.stay.party?.children)], ["3", "2"]) && full.roomId === "lux", full);

  check("нет дат — дат нет", parseBookingQuery({}).stay.checkIn === null);
  check("половина дат — дат нет", parseBookingQuery({ checkIn: "2026-11-10" }).stay.checkOut === null);
  check("выезд раньше заезда — дат нет", parseBookingQuery({ checkIn: "2026-11-13", checkOut: "2026-11-10" }).stay.checkIn === null);
  check("несуществующая дата — дат нет", parseBookingQuery({ checkIn: "2026-02-31", checkOut: "2026-03-04" }).stay.checkIn === null);
  check("мусор вместо даты — дат нет", parseBookingQuery({ checkIn: "завтра", checkOut: "послезавтра" }).stay.checkIn === null);
  check("прошлое остаётся: сервер объяснит", parseBookingQuery({ checkIn: "2020-01-01", checkOut: "2020-01-03" }).stay.checkIn === "2020-01-01");

  // Гости — только явно переданный состав; никакого «одного взрослого по умолчанию»
  check("без параметров гостей состава нет", parseBookingQuery({}).stay.party === null);
  check("только даты — состава нет", parseBookingQuery({ checkIn: "2026-11-10", checkOut: "2026-11-13" }).stay.party === null);
  check("явные adults и children — состав восстановлен", same([String(full.stay.party?.adults), String(full.stay.party?.children)], ["3", "2"]));
  check("adults без children — детей нет", parseBookingQuery({ adults: "2" }).stay.party?.children === 0);
  check("только children — состава нет", parseBookingQuery({ children: "2" }).stay.party === null);
  check("children без adults при датах — состава нет", parseBookingQuery({ checkIn: "2026-11-10", checkOut: "2026-11-13", children: "1" }).stay.party === null);
  check("adults=0 — состава нет (не превращается в 1)", parseBookingQuery({ adults: "0", children: "1" }).stay.party === null);
  check("мусорный adults — состава нет", parseBookingQuery({ adults: "много" }).stay.party === null);
  check("пустой adults — состава нет", parseBookingQuery({ adults: "" }).stay.party === null);
  check("четыре цифры — не число, состава нет", parseBookingQuery({ adults: "5000" }).stay.party === null);
  check("детей −1 при валидных взрослых — детей нет", parseBookingQuery({ adults: "2", children: "-1" }).stay.party?.children === 0);
  check("предел гостей — как в zod (50)", parseBookingQuery({ adults: "500", children: "70" }).stay.party?.adults === 50 && parseBookingQuery({ adults: "500", children: "70" }).stay.party?.children === 50);
  check("повторный параметр — первое значение", parseBookingQuery({ adults: ["4", "2"] }).stay.party?.adults === 4);
  check("makeParty: 0 взрослых — состава нет", makeParty(0, 0) === null && makeParty(0, 2) === null);
  check("makeParty: взрослый есть — состав", makeParty(1, 0)?.adults === 1);
  check("room пустой — нет", parseBookingQuery({ room: "" }).roomId === null);

  const query = bookingQueryString(full.stay, full.roomId);
  check("адрес собирается обратно", query === "checkIn=2026-11-10&checkOut=2026-11-13&adults=3&children=2&room=lux", query);
  check("без дат в адресе только гости", bookingQueryString({ ...STAY, checkIn: null, checkOut: null }) === "adults=2&children=0");

  // Адрес без состава не обрастает гостями
  const noParty = { ...STAY, party: null };
  check("без состава в адресе одни даты", bookingQueryString(noParty) === "checkIn=2026-11-10&checkOut=2026-11-13", bookingQueryString(noParty));
  check("без состава и без дат адрес пуст", bookingQueryString({ ...noParty, checkIn: null, checkOut: null }) === "");
  check("без состава room сохраняется", bookingQueryString(noParty, "lux") === "checkIn=2026-11-10&checkOut=2026-11-13&room=lux");
  check("без состава подборка сохраняется", bookingQueryString(noParty, null, ["lux"]) === "checkIn=2026-11-10&checkOut=2026-11-13&shortlist=lux");
  check("без состава, дат и room — только подборка", bookingQueryString({ ...noParty, checkIn: null, checkOut: null }, null, ["lux", "standard"]) === "shortlist=lux,standard");
  const roundTrip = parseBookingQuery(Object.fromEntries(new URLSearchParams(bookingQueryString(noParty, "lux", ["standard"]))));
  check("без состава адрес туда и обратно: состава всё ещё нет", roundTrip.stay.party === null && roundTrip.roomId === "lux" && same(roundTrip.shortlist, ["standard"]), roundTrip);
  const withParty = parseBookingQuery(Object.fromEntries(new URLSearchParams(bookingQueryString(full.stay, "lux", ["standard"]))));
  check("явный состав переживает адрес туда и обратно", withParty.stay.party?.adults === 3 && withParty.stay.party?.children === 2, withParty);
}

// ── 11. Подборка из каталога ────────────────────────────────────────────────────────────────

{
  check("подборка читается по порядку", same(parseShortlist("suite,standard"), ["suite", "standard"]));
  check("пробелы по краям срезаются", same(parseShortlist(" suite , standard "), ["suite", "standard"]));
  check("повторы убираются", same(parseShortlist("lux,lux,standard,lux"), ["lux", "standard"]));
  check("пустые части пропускаются", same(parseShortlist(",lux,,"), ["lux"]));
  check("чужие символы — мимо", same(parseShortlist("lux,<script>,a b,стандарт,room_ab12"), ["lux", "room_ab12"]));
  check("id длиннее 64 — мимо", same(parseShortlist(`${"x".repeat(65)},lux`), ["lux"]));
  check("id ровно 64 — принят", parseShortlist("x".repeat(64)).length === 1);
  const many = Array.from({ length: 80 }, (_, i) => `c${i}`).join(",");
  check(`больше ${MAX_SHORTLIST} — обрезается`, parseShortlist(many).length === MAX_SHORTLIST);
  check("пусто и null — пустая подборка", parseShortlist("").length === 0 && parseShortlist(null).length === 0);

  const fromUrl = parseBookingQuery({ shortlist: "lux,standard", room: "panorama" });
  check("адрес: подборка и room рядом", same(fromUrl.shortlist, ["lux", "standard"]) && fromUrl.roomId === "panorama", fromUrl);
  check("адрес: повторный параметр — первое значение", same(parseBookingQuery({ shortlist: ["lux", "standard"] }).shortlist, ["lux"]));
  check("адрес: без подборки — пусто", parseBookingQuery({}).shortlist.length === 0);
  check("адрес: только мусор — пусто", parseBookingQuery({ shortlist: "%%%" }).shortlist.length === 0);

  const query = bookingQueryString(STAY, "panorama", ["lux", "standard"]);
  check(
    "адрес собирается с подборкой, запятая не кодируется",
    query === "checkIn=2026-11-10&checkOut=2026-11-13&adults=2&children=0&room=panorama&shortlist=lux,standard",
    query
  );
  const back = parseBookingQuery(Object.fromEntries(new URLSearchParams(query)));
  check("подборка переживает адрес туда и обратно", same(back.shortlist, ["lux", "standard"]) && back.stay.checkIn === STAY.checkIn, back);
  const noDates = bookingQueryString({ ...STAY, checkIn: null, checkOut: null }, null, ["lux"]);
  check("без дат: гости и подборка", noDates === "adults=2&children=0&shortlist=lux", noDates);
  check("пустая подборка параметра не даёт", !bookingQueryString(STAY, null, []).includes("shortlist"));
  check("мусор в подборке в адрес не попадает", bookingQueryString(STAY, null, ["a&b=c", "lux"]).endsWith("&shortlist=lux"));
  check("serialize повторяет правило чтения", serializeShortlist(["lux", "lux", "bad id", "standard"]) === "lux,standard");

  check("toggle: добавляет в конец", same(toggleShortlist(["lux"], "standard"), ["lux", "standard"]));
  check("toggle: повторное нажатие убирает", same(toggleShortlist(["lux", "standard"], "lux"), ["standard"]));
  check("toggle: последний убран — пусто", toggleShortlist(["lux"], "lux").length === 0);
  check("toggle: плохой id не добавляется", same(toggleShortlist(["lux"], "a b"), ["lux"]));
  const full = Array.from({ length: MAX_SHORTLIST }, (_, i) => `c${i}`);
  check("toggle: технический предел", toggleShortlist(full, "lux").length === MAX_SHORTLIST);

  const catalog = CATEGORIES.map((category) => ({ id: category.id }));
  check(
    "порядок: подборка первой, в порядке каталога, а не добавления",
    same(orderByShortlist(catalog, ["lux", "standard"]).map((room) => room.id), ["standard", "lux", "panorama"])
  );
  check("порядок: неизвестный id ничего не меняет", same(orderByShortlist(catalog, ["ghost"]).map((room) => room.id), ["standard", "panorama", "lux"]));
  check("порядок: пустая подборка — каталог как есть", same(orderByShortlist(catalog, []).map((room) => room.id), ["standard", "panorama", "lux"]));
  const recommended = [catalog[1], catalog[2], catalog[0]];
  check(
    "порядок: подборка — в каноническом порядке, остальные — как были",
    same(orderByShortlist(catalog, ["standard", "lux"], recommended).map((room) => room.id), ["lux", "standard", "panorama"])
  );
  check(
    "порядок: канонический не зависит от порядка кликов",
    same(orderByShortlist(catalog, ["standard", "lux"], recommended).map((room) => room.id), orderByShortlist(catalog, ["lux", "standard"], recommended).map((room) => room.id))
  );

  // Подборка — только порядок показа: черновик на ней начинается пустым, счётчики 0
  const draft = initialDraft(parseBookingQuery({ shortlist: "lux,standard" }).stay);
  check("подборка не добавляет номеров в черновик", draft.rooms.length === 0);
}

// ── 12. Состав гостей не выбран (party = null) ──────────────────────────────────────────────

{
  const ctx = ctxOf(FREE);
  const none: DraftStay = { ...STAY, party: null };
  const empty = initialDraft(none);

  // Без гостей наличие и цены есть, но номер не добавить: «Сначала выберите гостей»
  check("без состава «+» закрыт причиной no_guests", addBlock(empty, ctx, "standard")?.code === "no_guests");
  check("без состава и без дат — тоже no_guests", addBlock(empty, ctxOf({ status: "idle" }), "standard")?.code === "no_guests");
  check("без состава занято — no_free", addBlock(empty, ctxOf(ready({ standard: 0, panorama: 3, lux: 2 })), "standard")?.code === "no_free");
  check("редьюсер без состава номер не добавляет", run(empty, add("standard", ctx)) === empty);
  check("без состава без номеров — только no_rooms", same(roomsIssues(empty, ctx).map((i) => i.code), ["no_rooms"]));

  // Состав сняли после выбора номеров: выбор не удаляется, одна понятная причина вместо вычислений над выдуманным числом
  const withRooms = run(initialDraft({ ...STAY, party: { adults: 5, children: 0 } }), add("standard", ctx), add("standard", ctx), add("standard", ctx), add("standard", ctx), add("standard", ctx));
  const five = run(withRooms, { type: "setStay", stay: none, ctx: ctxOf(FREE) });
  check("состав снят — номера на месте", five.rooms.length === 5);
  check("пять номеров без состава — только no_guests", same(roomsIssues(five, ctx).map((i) => i.code), ["no_guests"]), roomsIssues(five, ctx));
  check("без состава нет few_adults", !roomsIssues(five, ctx).some((i) => i.code === "few_adults"));
  check("без состава нет capacity_short", !roomsIssues(five, ctx).some((i) => i.code === "capacity_short"));

  const summary = capacitySummary(five, ctx);
  check("без состава need и missing — null, а не число", summary.need === null && summary.missing === null && summary.capacity === 10, summary);
  check("guestsNeeded без состава — null", guestsNeeded(none) === null && guestsNeeded(STAY) === 2);
  check("без состава группа «слишком большая» не бывает", !exceedsOnlineLimit(ctx, null));
  check("с составом exceedsOnlineLimit как прежде", exceedsOnlineLimit(ctx, 99) && !exceedsOnlineLimit(ctx, 2));

  // Дальше, где состав нужен, не пускает
  check("переход к услугам без состава не открывается", run(five, { type: "goTo", step: "extras", ctx }) === five);
  check("дальше нельзя", !canProceedFromGuests(five, ctx));
  const key = five.rooms[0].key;
  check("гостя в номер без состава добавить нельзя (no_party)", guestAddBlock(five, ctx, key, "adults")?.code === "no_party");
  check("редьюсер без состава гостей не двигает", run(five, { type: "changeGuests", key, kind: "adults", delta: 1, ctx }) === five);
  check("без состава распределение не плодит проблем", guestsIssues(five, ctx).length === 0);

  // Состав появляется только из явного выбора, и дальше всё работает
  const one = run(five, { type: "removeRoom", roomId: "standard", ctx: ctxOf(FREE) }, { type: "removeRoom", roomId: "standard", ctx: ctxOf(FREE) }, { type: "removeRoom", roomId: "standard", ctx: ctxOf(FREE) }, { type: "removeRoom", roomId: "standard", ctx: ctxOf(FREE) });
  check("один номер без состава — no_guests", same(roomsIssues(one, ctx).map((i) => i.code), ["no_guests"]));
  const chosen = run(one, { type: "setStay", stay: { ...none, party: { adults: 2, children: 0 } }, ctx: ctxOf(FREE) });
  check("с составом один номер получает гостей, причин нет", chosen.rooms[0].adults === 2 && roomsIssues(chosen, ctx).length === 0, roomsIssues(chosen, ctx));
  check("и пускает к услугам", run(chosen, { type: "goTo", step: "extras", ctx }).step === "extras");
  const shortOnce = run(chosen, { type: "setStay", stay: { ...none, party: { adults: 1, children: 3 } }, ctx: ctxOf(FREE) });
  check("с составом вместимость считается как раньше", roomsIssues(shortOnce, ctx).some((i) => i.code === "capacity_short"));

  // Состав можно снять: номера остаются, дальше снова no_guests
  const cleared = run(chosen, { type: "setStay", stay: { ...none, party: null }, ctx: ctxOf(FREE) });
  check("состав снят — номера на месте", cleared.rooms.length === 1);
  check("состав снят — снова no_guests", roomsIssues(cleared, ctx).some((i) => i.code === "no_guests"));
  check("состав снят — продолжить нельзя", !canProceedFromGuests(cleared, ctx));
}

// ── 13. Наличие и вместимость разделены: чистые правила без состава гостей ─────────────────────

{
  const room = (id: string, capacity: number, pricePerNight = 5000): ResolvedRoom =>
    ({ id, capacity, pricePerNight, unitsCount: 1 }) as unknown as ResolvedRoom;
  const small = room("small", 1);
  const mid = room("mid", 2);
  const big = room("big", 4);
  const state = (status: AvailabilityState["status"], unavailable: string[] = [], withdrawn: string[] = []): AvailabilityState => ({
    status,
    unavailableRoomIds: unavailable,
    withdrawnRoomIds: withdrawn,
  });
  const readyAll = state("ready");

  check("roomBlockReason: без состава вместимость не причина", roomBlockReason(small, { availability: readyAll, guests: null }) === null);
  check("roomBlockReason: с составом capacity как прежде", roomBlockReason(small, { availability: readyAll, guests: 2 }) === "capacity");
  check("roomBlockReason: без состава занятость работает", roomBlockReason(mid, { availability: state("ready", ["mid"]), guests: null }) === "busy");
  check("roomBlockReason: без состава снятая с продажи — withdrawn", roomBlockReason(mid, { availability: state("ready", [], ["mid"]), guests: null }) === "withdrawn");

  const rooms = [small, mid, big];
  const at = (availability: AvailabilityState, guests: number | null, hasDates = true) => searchOutcome(rooms, { availability, guests, hasDates });
  check("searchOutcome: без состава и свободных — available", at(readyAll, null) === "available");
  check("searchOutcome: без состава всё занято — allBusy", at(state("ready", ["small", "mid", "big"]), null) === "allBusy");
  check("searchOutcome: без состава и дат — idle", at(readyAll, null, false) === "idle");
  check("searchOutcome: без состава идёт проверка — checking", at(state("loading"), null) === "checking");
  check("searchOutcome: без состава проверка упала — error", at(state("error"), null) === "error");
  check("searchOutcome: без состава group не бывает", at(readyAll, null) !== "group");
  check("searchOutcome: с составом group как прежде", at(readyAll, 9) === "group");
  const onlySmallFree = state("ready", ["mid", "big"]);
  check("searchOutcome: с составом свободны только малые — noneForGuests", at(onlySmallFree, 3) === "noneForGuests");
  check("searchOutcome: без состава те же свободные подходят — available", at(onlySmallFree, null) === "available");
  check("outcomeHeading: без состава для group заголовка нет", outcomeHeading("group", null) === null && outcomeHeading("noneForGuests", null) === null);
  check("outcomeHeading: allBusy от гостей не зависит", outcomeHeading("allBusy", null) !== null);

  const freeNow = (guests: number | null) => freeAlternatives([small, mid, big], mid, { availability: readyAll, guests, nights: 3, limit: 5 });
  check("замены: без состава подходят и малые", freeNow(null).shown.some((entry) => entry.room.id === "small"), freeNow(null).shown.map((e) => e.room.id));
  check("замены: с составом малые отсеиваются", !freeNow(3).shown.some((entry) => entry.room.id === "small"));
  check("замены: сумма не зависит от гостей", freeNow(null).shown[0].stayTotal === 15000);
  check("freeSmallCapacity: без состава 0", freeSmallCapacity(rooms, readyAll, null) === 0 && freeSmallCapacity(rooms, readyAll, 3) === 2);

  // Цена номера без услуг — тот же расчёт, что и общая функция, при любом числе гостей
  const same3 = [1, 2, 7].every((guests) => calculateRoomTotal({ pricePerNight: 7300, nights: 4 }) === calculateTotal({ pricePerNight: 7300, nights: 4, guests, services: [] }));
  check("calculateRoomTotal совпадает с calculateTotal без услуг", same3 && calculateRoomTotal({ pricePerNight: 7300, nights: 4 }) === 29200);
}

// ── 14. Даты и адрес короткой формы: гости только из явного выбора ────────────────────────────

{
  const dates = { checkIn: "2026-11-10", checkOut: "2026-11-13" };
  check("stayQuery: без состава одни даты", stayQuery({ ...dates, party: null }) === "checkIn=2026-11-10&checkOut=2026-11-13");
  check("stayQuery: состав не передан — одни даты", stayQuery(dates) === "checkIn=2026-11-10&checkOut=2026-11-13");
  check("stayQuery: явный состав в адресе", stayQuery({ ...dates, party: { adults: 2, children: 1 } }) === "checkIn=2026-11-10&checkOut=2026-11-13&adults=2&children=1");
  check("stayQuery: без полной пары дат пусто, даже с составом", stayQuery({ checkIn: "2026-11-10", checkOut: null, party: { adults: 2, children: 0 } }) === "");
  check("withStay: без состава путь с датами", withStay("/rooms/suite", { ...dates, party: null }) === "/rooms/suite?checkIn=2026-11-10&checkOut=2026-11-13");
  check("withStay: без дат путь как есть", withStay("/rooms", { checkIn: null, checkOut: null, party: null }) === "/rooms");
}

// ── 15. Ближайшие даты: гости необязательны ──────────────────────────────────────────────────

{
  const parse = (query: Record<string, string>) => nearestStaysQuerySchema.safeParse({ checkIn: "2026-11-10", checkOut: "2026-11-13", ...query });
  const noGuests = parse({});
  check("nearest: запрос без guests принят", noGuests.success && noGuests.data.guests === undefined, noGuests.success ? noGuests.data : noGuests.error.issues);
  const some = parse({ guests: "3" });
  check("nearest: guests=3 читается числом", some.success && some.data.guests === 3);
  check("nearest: guests=0 отклонён (не «без ограничения»)", !parse({ guests: "0" }).success);
  check("nearest: пустой guests отклонён", !parse({ guests: "" }).success);
  check("nearest: guests выше предела отклонён", !parse({ guests: "51" }).success);
  check("nearest: guests=abc отклонён", !parse({ guests: "abc" }).success);
  check("nearest: roomId по-прежнему необязателен", parse({ roomId: "lux" }).success && parse({ guests: "2", roomId: "lux" }).success);
  check("nearest: выезд раньше заезда отклонён и без guests", !nearestStaysQuerySchema.safeParse({ checkIn: "2026-11-13", checkOut: "2026-11-10" }).success);
}

// ── 16. Короткая форма: вход в /booking только с датами ───────────────────────────────────────

{
  const dates = { checkIn: "2026-11-10", checkOut: "2026-11-13" };
  check("вход: только даты", bookingEntryHref(dates) === "/booking?checkIn=2026-11-10&checkOut=2026-11-13", bookingEntryHref(dates));
  check("вход: даты и подборка", bookingEntryHref(dates, null, ["lux", "standard"]) === "/booking?checkIn=2026-11-10&checkOut=2026-11-13&shortlist=lux,standard");
  check("вход: подборка без дат", bookingEntryHref({ checkIn: null, checkOut: null }, null, ["lux"]) === "/booking?shortlist=lux");
  check("вход: категория со страницы номера", bookingEntryHref(dates, "suite") === "/booking?checkIn=2026-11-10&checkOut=2026-11-13&room=suite");
  check("вход: ничего — просто /booking", bookingEntryHref({ checkIn: null, checkOut: null }) === "/booking");
  check("вход: гостей в адресе нет никогда", !/adults|children/.test(bookingEntryHref(dates, "suite", ["lux"])));
  const back = parseBookingQuery(Object.fromEntries(new URLSearchParams(bookingEntryHref(dates, "suite", ["lux"]).split("?")[1])));
  check("вход читается /booking: даты, room, подборка, состава нет", back.stay.checkIn === dates.checkIn && back.roomId === "suite" && same(back.shortlist, ["lux"]) && back.stay.party === null, back);

  // Проверка короткой формы — только даты: гостей у неё нет
  const future = { checkIn: "2099-01-10", checkOut: "2099-01-13" };
  check("валидация: верные даты — ошибок нет", Object.keys(validateSearch(future)).length === 0);
  const empty = validateSearch({ checkIn: null, checkOut: null });
  check("валидация: без дат ошибки только по датам", Object.keys(empty).sort().join() === "checkIn,checkOut", Object.keys(empty));
  check("валидация: выезд раньше заезда — ошибка выезда", Boolean(validateSearch({ checkIn: "2099-01-13", checkOut: "2099-01-10" }).checkOut));
}

// ── 17. Шаги «Дополнительно» и «Проверка»: услуги, контакты, допуск вперёд ───────────────────

{
  const ctx = ctxOf(FREE);
  const stay = { ...STAY, party: { adults: 2, children: 1 } };
  const two = blank(run(initialDraft(stay), add("standard", ctx), add("standard", ctx)));
  const [a, b] = two.rooms.map((room) => room.key);
  const placed = run(two, { type: "changeGuests", key: a, kind: "adults", delta: 1, ctx }, { type: "changeGuests", key: a, kind: "children", delta: 1, ctx }, { type: "changeGuests", key: b, kind: "adults", delta: 1, ctx });
  check("размещение готово, когда все гости распределены", placementReady(placed, ctx));
  check("к услугам не пускает, пока гости не распределены", run(two, { type: "goTo", step: "extras", ctx }).step === "placement");
  check("к проверке нельзя минуя контакты", run(placed, { type: "goTo", step: "review", ctx }).step === "placement");

  const onExtras = run(placed, { type: "goTo", step: "extras", ctx });
  check("к услугам пускает", onExtras.step === "extras");
  const contacts = { name: "Мария Иванова", phone: "+7 900 000-00-00", email: "" };
  const filled = run(onExtras, { type: "setContact", contact: contacts });
  check("с контактами пускает к проверке", run(filled, { type: "goTo", step: "review", ctx }).step === "review");
  check("без имени — нет", run(onExtras, { type: "setContact", contact: { ...contacts, name: " " } }, { type: "goTo", step: "review", ctx }).step === "extras");
  check("почта не обязательна, пока отель не решил иначе", contactsReady(contacts) && !contactsReady(contacts, true));
  check("почта с ошибкой — отказ", contactIssues({ ...contacts, email: "ivanova@" }).email === "invalid");

  const withService = run(filled, { type: "toggleService", key: a, serviceId: "breakfast", ctx }, { type: "toggleService", key: b, serviceId: "breakfast", ctx }, { type: "toggleService", key: b, serviceId: "breakfast", ctx });
  check("услуга номера включается и выключается по номеру", same(withService.rooms[0].services, ["breakfast"]) && withService.rooms[1].services.length === 0);
  const pruned = run(withService, { type: "syncServices", validIds: ["transfer"], ctx });
  check("недоступные услуги убираются из черновика", pruned.rooms[0].services.length === 0);
  const removedRoom = run(filled, { type: "toggleService", key: b, serviceId: "breakfast", ctx }, { type: "removeRoom", roomId: "standard", ctx });
  check("убранный номер уносит свои услуги", removedRoom.rooms.every((room) => room.services.length === 0));

  // Страница открыта с «review», а размещение после смены наличия уже не годится — возврат на шаг 1
  const review = run(filled, { type: "goTo", step: "review", ctx });
  check("effectiveStep: всё выполнено — шаг как выбран", effectiveStep(review, ctx) === "review");
  check("effectiveStep: наличие уменьшилось — назад к размещению", effectiveStep(review, ctxOf(ready({ standard: 0, panorama: 3, lux: 2 }))) === "placement");
  check("effectiveStep: пока проверяется наличие — шаг не сбрасывается", effectiveStep(review, ctxOf({ status: "loading" })) === "review");
  check("effectiveStep: контакты пропали — шаг «Дополнительно»", effectiveStep(run(review, { type: "setContact", contact: { phone: "" } }), ctx) === "extras");
  check("назад можно всегда", run(review, { type: "goTo", step: "placement", ctx: ctxOf({ status: "idle" }) }).step === "placement");
  check("один номер: счётчики руками не меняются", (() => { const one = run(initialDraft(stay), add("lux", ctx)); return run(one, inc(one.rooms[0].key, "adults")) === one; })());

  // Хранилище: круг «сохранить — прочитать» и негодные данные
  const stored = parseStoredDraft(JSON.parse(JSON.stringify(serializeDraft(review))));
  check("хранилище: черновик читается как был", stored !== null && stored.rooms.length === 2 && stored.contact.name === contacts.name && stored.step === "review" && stored.nextKey === review.nextKey, stored);
  check("хранилище: стабильные ключи позиций", stored !== null && same(stored.rooms.map((room) => room.key), review.rooms.map((room) => room.key)));
  check("хранилище: мусор отвергается", parseStoredDraft(null) === null && parseStoredDraft("x") === null && parseStoredDraft({ v: 99 }) === null && parseStoredDraft({ v: 1, stay: 5 }) === null);
  const broken = JSON.parse(JSON.stringify(serializeDraft(review)));
  broken.rooms[0].adults = -4;
  broken.rooms[1].key = broken.rooms[0].key;
  check("хранилище: отрицательные гости и повтор ключа — отказ", parseStoredDraft(broken) === null);
  check("хранилище: пароли и согласия в черновик не пишутся", !JSON.stringify(serializeDraft(review)).includes("consent"));
}

// ── 18. Расселение: сценарии задания и порядок проверок ─────────────────────────────────────

{
  const ctx: DraftContext = { categories: CATEGORIES, availability: FREE, maxRooms: 5 };
  const party = (adults: number, children = 0) => ({ ...STAY, party: { adults, children } });

  // 1. 2 взрослых → один номер: блока и плашки нет, сразу можно дальше
  const s1 = run(initialDraft(party(2)), add("standard", ctx));
  const s1Status = placementStatus(s1, ctx);
  check("сц.1: все в номере, готово", s1.rooms[0].adults === 2 && s1Status.code === "ready");
  check("сц.1: плашки нет", !placementBannerVisible(s1, s1Status));

  // 2. 3 взрослых → один двухместный: только «Не хватает мест»
  const s2 = run(initialDraft(party(3)), add("standard", ctx));
  const s2Status = placementStatus(s2, ctx);
  check("сц.2: не хватает мест, плашка есть", s2Status.code === "capacity_short" && s2Status.capacity === 2 && s2Status.need === 3 && placementBannerVisible(s2, s2Status), s2Status);
  check("сц.2: гостей автоматически в номер не посадили", s2.rooms[0].adults === 0);

  // 3. 5 взрослых → вариант → номера пустые → расселить 2+2+1 → готово
  const s3Pick = suggestRooms(
    CATEGORIES.map((category) => ({ id: category.id, capacity: category.capacity, free: FREE.status === "ready" ? (FREE.free[category.id] ?? 0) : 0, pricePerNight: { standard: 100, panorama: 200, lux: 150 }[category.id] ?? 0 })),
    5,
    { maxRooms: 5, adults: 5 }
  );
  check("сц.3: вариант найден", s3Pick !== null);
  const s3Empty = run(initialDraft(party(5)), { type: "addRooms", roomIds: s3Pick?.roomIds ?? [], ctx });
  check("сц.3: номера добавлены пустыми", s3Empty.rooms.length >= 2 && s3Empty.rooms.every((room) => room.adults + room.children === 0), s3Empty.rooms);
  const threeStd = run(initialDraft(party(5)), { type: "addRooms", roomIds: ["standard", "standard", "standard"], ctx });
  const [r1, r2, r3] = threeStd.rooms.map((room) => room.key);
  check("сц.3: пока никого — «неразмещённые», плашка есть", placementStatus(threeStd, ctx).code === "unplaced" && placementBannerVisible(threeStd, placementStatus(threeStd, ctx)));
  const s3 = run(threeStd, inc(r1, "adults"), inc(r1, "adults"), inc(r2, "adults"), inc(r2, "adults"), inc(r3, "adults"));
  check("сц.3: расселили 2+2+1 — готово, зелёная плашка", placementStatus(s3, ctx).code === "ready" && placementBannerVisible(s3, placementStatus(s3, ctx)));

  // 4. Убрали взрослого из номера: общее число то же, «ещё 1 взрослый без номера»
  const s4 = run(s3, { type: "changeGuests", key: r1, kind: "adults", delta: -1, ctx });
  const s4Status = placementStatus(s4, ctx);
  check("сц.4: общее число не изменилось", s4.stay.party?.adults === 5);
  check("сц.4: один неразмещённый", s4Status.code === "unplaced" && s4Status.adults === 1 && s4Status.children === 0, s4Status);

  // 5. Убрали номер: гости неразмещённые; остался один и все помещаются — блока и плашки снова нет
  const s5 = run(s3, { type: "removeRoom", roomId: "standard", key: r3, ctx });
  check("сц.5: гость убранного номера без номера", distribution(s5).remainingAdults === 1);
  const s5Pair = run(initialDraft(party(2)), { type: "addRooms", roomIds: ["standard", "standard"], ctx });
  const s5One = run(s5Pair, { type: "removeRoom", roomId: "standard", ctx });
  check("сц.5: один номер, все помещаются — все в нём, плашки нет", s5One.rooms[0].adults === 2 && !placementBannerVisible(s5One, placementStatus(s5One, ctx)));

  // 6. Уменьшили гостей после расселения: снимаются с последних
  const s6 = run(s3, { type: "setStay", stay: party(4), ctx });
  check("сц.6: снят гость последнего номера", s6.rooms[0].adults === 2 && s6.rooms[1].adults === 2 && s6.rooms[2].adults === 0, s6.rooms);
  const s6More = run(s3, { type: "setStay", stay: party(6), ctx });
  check("сц.6: прибавили — новый неразмещённый, размещённые на месте", distribution(s6More).remainingAdults === 1 && s6More.rooms[0].adults === 2);

  // 7. Ребёнок без взрослого: нельзя продолжить, понятная причина
  const kids = run(initialDraft(party(2, 1)), add("standard", ctx), add("standard", ctx));
  const [k1, k2] = kids.rooms.map((room) => room.key);
  const s7 = run(kids, inc(k1, "adults"), inc(k1, "adults"), inc(k2, "children"));
  const s7Status = placementStatus(s7, ctx);
  check("сц.7: номер с ребёнком без взрослого", s7Status.code === "room_problem" && s7Status.roomIndex === 1 && s7Status.problem === "children_only", s7Status);
  check("сц.7: дальше нельзя", run(s7, { type: "goTo", step: "extras", ctx }).step === "placement");

  // Правила «+» в номере
  check("«+» только при неразмещённых: все размещены — all_distributed", guestAddBlock(s3, ctx, r3, "adults")?.code === "all_distributed");
  const roomFull = run(threeStd, inc(r1, "adults"), inc(r1, "adults"));
  check("«+» только при месте в номере: room_full", guestAddBlock(roomFull, ctx, r1, "adults")?.code === "room_full");
  check("«+» сверх места не меняет состояние", run(roomFull, inc(r1, "adults")) === roomFull);
  const s1To2 = run(s1, add("standard", ctx));
  check("второй номер пустой, первый оставляет гостей", s1To2.rooms[0].adults === 2 && s1To2.rooms[1].adults === 0);

  // Порядок проверок: нет дат → нет номеров → не хватает мест → неразмещённые → номер без взрослого/пустой
  const idle = ctxOf({ status: "idle" });
  check("порядок: без дат — no_dates даже без номеров", placementStatus(initialDraft(party(2)), idle).code === "no_dates");
  check("порядок: с датами без номеров — no_rooms", placementStatus(initialDraft(party(2)), ctx).code === "no_rooms");
  const shortUnplaced = run(initialDraft(party(5)), add("standard", ctx), add("standard", ctx));
  check("порядок: мест нет раньше неразмещённых", placementStatus(shortUnplaced, ctx).code === "capacity_short");
  const emptyRoom = run(initialDraft(party(2)), add("standard", ctx), add("standard", ctx), inc("r1", "adults"), inc("r1", "adults"));
  const emptyStatus = placementStatus(emptyRoom, ctx);
  check("порядок: все размещены, один номер пуст — empty с номером", emptyStatus.code === "room_problem" && emptyStatus.roomIndex === 1 && emptyStatus.problem === "empty", emptyStatus);

  // ready тогда и только тогда, когда placementReady
  for (const [name, state] of [["s1", s1], ["s2", s2], ["s3", s3], ["s4", s4], ["s5", s5], ["s7", s7], ["empty", emptyRoom]] as const) {
    check(`ready ⇔ placementReady: ${name}`, (placementStatus(state, ctx).code === "ready") === placementReady(state, ctx));
  }

  // addRooms — всё или ничего
  const tight = ctxOf(ready({ standard: 1, panorama: 3, lux: 2 }));
  const refused = run(initialDraft(party(5)), { type: "addRooms", roomIds: ["standard", "standard"], ctx: tight });
  check("addRooms: нельзя целиком — ничего не добавлено", refused.rooms.length === 0);

  // Старый черновик приводится к правилам при восстановлении
  const old = initialDraft(party(3));
  const restored = run(old, {
    type: "restore",
    ctx,
    state: { ...old, rooms: [{ key: "r1", roomId: "standard", adults: 3, children: 0, services: [] }], nextKey: 2 },
  });
  check("старый черновик: больше вместимости — номер обнулён, не хватает мест", restored.rooms[0].adults === 0 && placementStatus(restored, ctx).code === "capacity_short", restored.rooms);
  const over = run(old, {
    type: "restore",
    ctx,
    state: {
      ...old,
      rooms: [
        { key: "r1", roomId: "lux", adults: 3, children: 0, services: [] },
        { key: "r2", roomId: "lux", adults: 2, children: 0, services: [] },
      ],
      nextKey: 3,
    },
  });
  check("старый черновик: лишние сняты с последнего номера", over.rooms[0].adults === 3 && over.rooms[1].adults === 0, over.rooms);

  // Самый большой номер — среди свободных
  check("самый большой среди свободных", largestRoomCapacity(ctxOf(ready({ standard: 2, panorama: 0, lux: 0 }))) === 2 && largestRoomCapacity(ctx) === 3);
  check("без дат — среди всех", largestRoomCapacity(idle) === 3);
  check("всё занято — 0", largestRoomCapacity(ctxOf(ready({}))) === 0);
}

// ── 19. Подбор варианта ───────────────────────────────────────────────────────────────────────

{
  const cats = [
    { id: "std", capacity: 2, free: 3, pricePerNight: 6900 },
    { id: "pan", capacity: 2, free: 2, pricePerNight: 8900 },
    { id: "lux", capacity: 4, free: 1, pricePerNight: 14000 },
  ];
  const options = { maxRooms: 5, adults: 5 };
  const price = (result: ReturnType<typeof suggestRooms>, source = cats) => result?.roomIds.reduce((sum, id) => sum + (source.find((c) => c.id === id)?.pricePerNight ?? 0), 0);

  const five = suggestRooms(cats, 5, options);
  check("самый дешёвый: 3 × Стандарт дешевле 2 + Люкс", same(five?.roomIds ?? [], ["std", "std", "std"]), five);
  check("счётчики в порядке каталога", five?.counts[0]?.roomId === "std" && five.counts[0].count === 3);

  const brute = (source: typeof cats, need: number, limit: number) => {
    let best: { price: number; rooms: number } | null = null;
    const walk = (index: number, rooms: number, capacity: number, cost: number) => {
      if (index === source.length) {
        if (rooms > 0 && rooms <= limit && capacity >= need && (!best || cost < best.price || (cost === best.price && rooms < best.rooms))) best = { price: cost, rooms };
        return;
      }
      for (let count = 0; count <= source[index].free; count += 1) walk(index + 1, rooms + count, capacity + count * source[index].capacity, cost + count * source[index].pricePerNight);
    };
    walk(0, 0, 0, 0);
    return best as { price: number; rooms: number } | null;
  };
  // Сверка с полным перебором на разных наборах
  const sets = [
    cats,
    [{ id: "a", capacity: 1, free: 4, pricePerNight: 100 }, { id: "b", capacity: 3, free: 2, pricePerNight: 300 }],
    [{ id: "a", capacity: 2, free: 2, pricePerNight: 500 }, { id: "b", capacity: 4, free: 1, pricePerNight: 1000 }, { id: "c", capacity: 5, free: 1, pricePerNight: 1000 }],
    [{ id: "a", capacity: 2, free: 5, pricePerNight: 0 }, { id: "b", capacity: 3, free: 1, pricePerNight: 0 }],
  ];
  for (const [setIndex, source] of sets.entries()) {
    for (let need = 1; need <= 12; need += 1) {
      for (const limit of [1, 2, 3, 5]) {
        const got = suggestRooms(source, need, { maxRooms: limit, adults: 9 });
        const expected = brute(source, need, limit);
        const ok = expected === null ? got === null : got !== null && price(got, source) === expected.price && got.roomIds.length === expected.rooms;
        check(`сверка с перебором: набор ${setIndex}, гостей ${need}, лимит ${limit}`, ok, { got: got?.roomIds, expected });
      }
    }
  }

  check("при равной цене — меньше номеров", suggestRooms([{ id: "a", capacity: 2, free: 2, pricePerNight: 500 }, { id: "b", capacity: 4, free: 1, pricePerNight: 1000 }], 4, options)?.roomIds.length === 1);
  check("не больше номеров, чем взрослых", suggestRooms([{ id: "a", capacity: 2, free: 9, pricePerNight: 100 }], 5, { maxRooms: 5, adults: 2 }) === null);
  check("не больше лимита номеров", suggestRooms([{ id: "a", capacity: 2, free: 9, pricePerNight: 100 }], 12, { maxRooms: 5, adults: 12 }) === null);
  check("только свободные", suggestRooms([{ id: "a", capacity: 4, free: 0, pricePerNight: 1 }, { id: "b", capacity: 2, free: 2, pricePerNight: 100 }], 4, options)?.roomIds.join() === "b,b");
  check("вместимость 0 не считается", suggestRooms([{ id: "a", capacity: 0, free: 5, pricePerNight: 1 }], 1, options) === null);
  check("нет гостей или категорий — нет варианта", suggestRooms(cats, 0, options) === null && suggestRooms([], 3, options) === null);

  const started = Date.now();
  const many = Array.from({ length: 12 }, (_, index) => ({ id: `c${index}`, capacity: 1 + (index % 4), free: 20, pricePerNight: 1000 + index * 137 }));
  const large = suggestRooms(many, 60, { maxRooms: 20, adults: 40 });
  check("12 категорий по 20 свободных, лимит 20: быстро (перебор бы завис)", large !== null && Date.now() - started < 1000, Date.now() - started);
}

// ── 20. Услуги в сводке: суммы — из строк расчёта ─────────────────────────────────────────────

{
  const ctx = ctxOf(FREE);
  const stay = { ...STAY, party: { adults: 3, children: 0 } };
  const two = run(initialDraft(stay), add("standard", ctx), add("standard", ctx));
  const [a, b] = two.rooms.map((room) => room.key);
  const placed = run(
    two,
    inc(a, "adults"),
    inc(a, "adults"),
    inc(b, "adults"),
    { type: "toggleService", key: a, serviceId: "bf", ctx },
    { type: "toggleService", key: b, serviceId: "bf", ctx },
    { type: "toggleService", key: b, serviceId: "park", ctx }
  );
  const services = [
    { id: "bf", name: "Завтрак", description: "", price: 500, unit: "per_person_per_night" as const, bookingScope: "room" as const, category: null },
    { id: "park", name: "Парковка", description: "", price: 400, unit: "per_night" as const, bookingScope: "room" as const, category: null },
  ];
  const totals = draftTotals(placed, [{ id: "standard", name: "Стандарт", pricePerNight: 1000 }], services);
  const lines = serviceSummaryLines(totals);
  const breakfast = lines.find((line) => line.service.id === "bf");
  const parking = lines.find((line) => line.service.id === "park");
  check("одна строка на услугу, во всех номерах", lines.length === 2 && breakfast?.allRooms === true && breakfast.guests === 3 && breakfast.amount === 500 * 3 * 3, breakfast);
  check("услуга не во всех номерах — их номера", parking?.allRooms === false && parking.roomNumbers.join() === "2" && parking.amount === 400 * 3, parking);
  check("сумма строк сводки равна сумме услуг заявки", lines.reduce((sum, line) => sum + line.amount, 0) === totals.servicesAmount);
  const noDates = draftTotals({ stay: { ...stay, checkIn: null, checkOut: null }, rooms: placed.rooms }, [{ id: "standard", name: "Стандарт", pricePerNight: 1000 }], services);
  check("без дат номера в сводке есть, сумм нет", noDates.rooms.length === 2 && noDates.total === 0 && noDates.nights === 0);
}

// ── 21. Отель без детей, снятая категория, заняты все ───
{
  const ctx = ctxOf(FREE);
  const twoAndTwo = { adults: 2, children: 2 };
  check("без детей: дети обнуляются, взрослые те же", partyWithoutChildren(twoAndTwo)?.children === 0 && partyWithoutChildren(twoAndTwo)?.adults === 2);
  check("без детей: нулевой и пустой состав не меняются", partyWithoutChildren({ adults: 2, children: 0 })?.children === 0 && partyWithoutChildren(null) === null);

  const stay = { checkIn: "2030-06-10", checkOut: "2030-06-12", party: { adults: 2, children: 1 } };
  const two = run(initialDraft(stay), { type: "addRoom", roomId: "standard", ctx }, { type: "addRoom", roomId: "standard", ctx });
  const kid = run(two, { type: "changeGuests", key: two.rooms[1].key, kind: "children", delta: 1, ctx });
  const restored = draftReducer(kid, { type: "restore", state: { ...kid, stay: { ...stay, party: partyWithoutChildren(stay.party) } }, ctx });
  check("старый черновик с ребёнком в номере: после обнуления детей в номерах нет", restored.rooms.every((room) => room.children === 0));

  const withdrawn: DraftContext = { ...ctx, categories: ctx.categories.filter((category) => category.id !== "standard") };
  const mixed = run(initialDraft({ ...stay, party: { adults: 3, children: 0 } }), { type: "addRoom", roomId: "standard", ctx }, { type: "addRoom", roomId: "lux", ctx });
  const pruned = draftReducer(mixed, { type: "pruneRooms", ctx: withdrawn });
  check("снятая категория: её номер убран, остальные на месте", pruned.rooms.length === 1 && pruned.rooms[0].roomId === "lux");
  check("снятая категория: оставшийся один номер принимает всех, кто в него помещается", pruned.rooms[0].adults === 3 && placementStatus(pruned, withdrawn).code === "ready");
  check("все категории в продаже: состояние не меняется", draftReducer(mixed, { type: "pruneRooms", ctx }) === mixed);

  const five = run(initialDraft({ ...stay, party: { adults: 5, children: 0 } }), ...["standard", "standard", "standard", "standard", "standard"].map((id) => add(id, ctx)));
  check("5 взрослых и 5 номеров: причина — предел заявки, а не «добавьте взрослого»", addBlock(five, ctx, "panorama")?.code === "max_rooms");
  const stuck = run(initialDraft({ ...stay, party: { adults: 1, children: 2 } }), add("standard", ctx));
  check("1 взрослый и 2 детей в номере на двоих: мест не хватает, а добавить номер нельзя", placementStatus(stuck, ctx).code === "capacity_short" && !canAddAny(stuck, ctx));

  check("заняты все: да", everythingBusy(ctxOf(ready({ standard: 0, panorama: 0, lux: 0 }))));
  check("заняты не все: нет", !everythingBusy(ctxOf(ready({ standard: 1, panorama: 0, lux: 0 }))));
  check("в продаже ни одной категории: брать нечего", everythingBusy({ ...ctx, categories: [] }));
  check("наличие не проверено: неизвестно, не «заняты»", !everythingBusy(ctxOf({ status: "idle" })) && !everythingBusy(ctxOf({ status: "loading" })) && !everythingBusy(ctxOf({ status: "error" })));
}

// ── 22. Услуги: «на всю заявку» один раз в первом номере, «на номер» — по номерам (этап 3) ───
{
  const ctx: DraftContext = { ...ctxOf(FREE), requestServiceIds: ["park", "transfer"] };
  const stay = { ...STAY, party: { adults: 3, children: 0 } };
  const three = run(initialDraft(stay), add("standard", ctx), add("standard", ctx), add("standard", ctx));
  const [a, b, c] = three.rooms.map((room) => room.key);
  const inFirstOnly = (state: DraftState, id: string) => state.rooms[0].services.filter((x) => x === id).length === 1 && state.rooms.slice(1).every((room) => !room.services.includes(id));
  const toggle = (key: string, serviceId: string): DraftAction => ({ type: "toggleService", key, serviceId, ctx });

  check("услуга всей заявки из номера 3 попадает в первый, а не в третий", inFirstOnly(run(three, toggle(c, "park")), "park"));
  check("повторное нажатие снимает её, откуда бы ни пришло", run(three, toggle(a, "park"), toggle(b, "park")).rooms.every((room) => !room.services.includes("park")));
  check("услуга «на номер» остаётся в своём номере", same(run(three, toggle(b, "bf")).rooms.map((room) => String(room.services.length)), ["0", "1", "0"]));
  check("в первом номере обе живут рядом и не мешают", same(run(three, toggle(a, "bf"), toggle(c, "park")).rooms[0].services, ["bf", "park"]));

  const everywhere = run(three, toggle(b, "bf"), { type: "addServiceToAllRooms", serviceId: "bf", ctx });
  check("«во все номера»: услуга в каждом номере по разу", everywhere.rooms.every((room) => room.services.filter((id) => id === "bf").length === 1));
  check("«во все номера» не размножает услугу всей заявки", inFirstOnly(run(three, toggle(a, "park"), { type: "addServiceToAllRooms", serviceId: "park", ctx }), "park"));

  const both = run(three, toggle(a, "park"), toggle(a, "bf"), toggle(b, "bf"));
  const noFirst = run(both, { type: "removeRoom", roomId: "standard", key: a, ctx });
  check("убрали номер 1: услуга всей заявки на новом первом, услуга «на номер» ушла с ним", same(noFirst.rooms[0].services, ["bf", "park"]) && noFirst.rooms.length === 2);
  check("убрали номер 2: услуга всей заявки на месте", same(run(both, { type: "removeRoom", roomId: "standard", key: b, ctx }).rooms[0].services, ["park", "bf"]));
  check("уведомление: номер 1 с услугой «на номер» — услуги теряются", servicesLostWithRoom(both, ctx, 0));
  const onlyShared = run(three, toggle(a, "park"));
  check("уведомление: номер 1 только с услугой всей заявки — ничего не потеряно", !servicesLostWithRoom(onlyShared, ctx, 0));
  check("уведомление: номер без услуг — ничего не потеряно", !servicesLostWithRoom(onlyShared, ctx, 1));
  check("уведомление: единственный номер уносит и услугу всей заявки", servicesLostWithRoom(run(initialDraft(STAY), add("standard", ctx), toggle("r1", "park")), ctx, 0));
  const lastOne = run(onlyShared, { type: "removeRoom", roomId: "standard", key: a, ctx }, { type: "removeRoom", roomId: "standard", key: b, ctx });
  check("остался один номер: услуга всей заявки у него", same(lastOne.rooms[0].services, ["park"]));

  const oldDraft: DraftState = { ...three, rooms: three.rooms.map((room, index) => ({ ...room, services: index === 0 ? ["bf"] : ["park", "bf"] })) };
  const restored = draftReducer(three, { type: "restore", state: oldDraft, ctx });
  check("черновик вкладки до этапа 3: услуга всей заявки один раз в первом", same(restored.rooms[0].services, ["bf", "park"]) && restored.rooms.slice(1).every((room) => same(room.services, ["bf"])));

  const scopeChanged = run({ ...oldDraft }, { type: "syncServices", validIds: ["bf", "park"], ctx });
  check("признак сменился после обновления: услуга встаёт в первый номер", inFirstOnly(scopeChanged, "park"));
  check("ничего не изменилось — состояние то же (нет лишней перерисовки)", run(scopeChanged, { type: "syncServices", validIds: ["bf", "park"], ctx }) === scopeChanged);
  check("снятая услуга уходит отовсюду", run(scopeChanged, { type: "syncServices", validIds: ["bf"], ctx }).rooms.every((room) => !room.services.includes("park")));

  const withdrawnFirst = run(initialDraft(stay), add("standard", ctx), add("panorama", ctx), toggle("r1", "park"));
  const pruned = draftReducer(withdrawnFirst, { type: "pruneRooms", ctx: { ...ctx, categories: ctx.categories.filter((category) => category.id !== "standard") } });
  check("категорию первого номера сняли с продажи: услуга всей заявки перешла на новый первый", pruned.rooms.length === 1 && same(pruned.rooms[0].services, ["park"]));

  const parsed = parseStoredDraft(JSON.parse(JSON.stringify(serializeDraft(both))));
  check("черновик с услугами обоих типов переживает хранилище", parsed !== null && same(parsed.rooms[0].services, both.rooms[0].services));

  check("общее правило: пусто — пусто", requestServicesToFirstRoom([], () => true).length === 0);
  check("общее правило: неизвестная услуга остаётся на месте", same(requestServicesToFirstRoom([[], ["x"]], () => false)[1], ["x"]));
  check("общее правило: услуга одна на всю заявку и из нескольких номеров", same(requestServicesToFirstRoom([["p"], ["p"], ["p", "b"]], (id) => id === "p").flat(), ["p", "b"]));
}

// ── 23. Раскладка услуг и подписи на шаге 2 ───
{
  const service = (id: string, unit: BookingService["unit"], bookingScope: BookingService["bookingScope"], category: BookingService["category"], price = 500): BookingService => ({ id, name: id, description: "", price, unit, bookingScope, category });
  const list = [service("bf", "per_person_per_night", "room", "food"), service("park", "per_night", "request", "hotel", 400), service("crib", "once", "room", null, 0), service("transfer", "once", "request", "trip", 1800)];
  const categories = [
    { key: "food" as const, name: "Питание", icon: "food" as const },
    { key: "hotel" as const, name: "В отеле", icon: "hotel" as const },
    { key: "wellness" as const, name: "Отдых", icon: "wellness" as const },
    { key: "extra" as const, name: "Дополнительные услуги", icon: "request" as const },
    { key: "trip" as const, name: "Для поездки", icon: "trip" as const },
  ];
  const split = splitFormServices(list);
  check("две части: услуга только в своей", same(split.requestLevel.map((s) => s.id), ["park", "transfer"]) && same(split.perRoom.map((s) => s.id), ["bf", "crib"]));
  const groups = groupFormServices(list, categories);
  check("группы в порядке владельца, пустой нет, без категории — в общей", same(groups.map((g) => g.category.key), ["food", "hotel", "extra", "trip"]));
  check("нет услуг — нет групп и частей", groupFormServices([], categories).length === 0 && splitFormServices([]).perRoom.length === 0);
  check("нет категорий в настройках — групп нет, падения нет", groupFormServices(list, []).length === 0);
  check("самая низкая цена без бесплатных; только бесплатные — null", lowestPrice(list) === 400 && lowestPrice([list[2]]) === null);

  const norm = (text: string | null) => (text ?? "").replace(/\u00a0|\u202f/g, " ");
  check("подпись группы: число и цена", norm(groupSummaryLabel(2, 500, [])) === "2 услуги · от 500 ₽", norm(groupSummaryLabel(2, 500, [])));
  check("подпись группы: только бесплатные — без цены", groupSummaryLabel(1, null, []) === "1 услуга");
  check("подпись группы: выбранное", groupSummaryLabel(2, 500, ["Завтрак", "Ужин"]) === "Выбрано: Завтрак, Ужин");

  const unitOf = (s: BookingService) => { const parts = servicePriceParts(s); return norm(`${parts.price}${parts.unit ? ` ${parts.unit}` : ""}`); };
  check("цена: с человека в сутки", unitOf(service("a", "per_person_per_night", "room", null)) === "500 ₽ с человека в сутки");
  check("цена: разово на всю заявку — без единицы", unitOf(service("a", "once", "request", null, 1800)) === "1 800 ₽");
  check("цена: в сутки", unitOf(service("a", "per_night", "request", null, 400)) === "400 ₽ в сутки");
  check("цена: разово на номер — «за номер»", unitOf(service("a", "once", "room", null, 1500)) === "1 500 ₽ за номер");
  check("цена: бесплатная", unitOf(service("a", "once", "room", null, 0)) === "Бесплатно");

  const calc = (s: BookingService, amount: number, guests: number, nights: number) => norm(serviceCalcLabel(s, amount, guests, nights));
  check("расчёт: с человека в сутки", calc(service("a", "per_person_per_night", "room", null), 4000, 2, 4) === "500 ₽ × 2 гостя × 4 ночи = 4 000 ₽", calc(service("a", "per_person_per_night", "room", null), 4000, 2, 4));
  check("расчёт: с человека", calc(service("a", "per_person", "room", null), 1000, 2, 4) === "500 ₽ × 2 гостя = 1 000 ₽");
  check("расчёт: за ночь", calc(service("a", "per_night", "request", null, 400), 1600, 2, 4) === "400 ₽ × 4 ночи = 1 600 ₽");
  check("расчёт: разовая и бесплатная — без строки", serviceCalcLabel(service("a", "once", "room", null), 500, 2, 4) === null && serviceCalcLabel(service("a", "per_night", "room", null, 0), 0, 2, 4) === null);

  const ctx: DraftContext = { ...ctxOf(FREE), requestServiceIds: ["park"] };
  const placed = run(initialDraft({ ...STAY, party: { adults: 2, children: 0 } }), add("standard", ctx), add("standard", ctx));
  const withPark = run(placed, { type: "toggleService", key: placed.rooms[0].key, serviceId: "park", ctx }, { type: "toggleService", key: placed.rooms[0].key, serviceId: "bf", ctx }, { type: "changeGuests", key: placed.rooms[0].key, kind: "adults", delta: 1, ctx }, { type: "changeGuests", key: placed.rooms[1].key, kind: "adults", delta: 1, ctx }, { type: "addServiceToAllRooms", serviceId: "bf", ctx });
  const totals = draftTotals(withPark, [{ id: "standard", name: "Стандарт", pricePerNight: 1000 }], list);
  const lines = serviceSummaryLines(totals);
  const park = lines.find((line) => line.service.id === "park")!;
  const bf = lines.find((line) => line.service.id === "bf")!;
  check("сводка: услуга всей заявки не называет «Номер 1»", park.requestLevel && !serviceLineDetail(park, totals.nights, 2).includes("Номер"), serviceLineDetail(park, totals.nights, 2));
  check("сводка: услуга всей заявки подписана и один множитель ночей", norm(serviceLineDetail(park, 2, 2)) === "Для всей заявки · 400 ₽ × 2 ночи", norm(serviceLineDetail(park, 2, 2)));
  check("сводка: услуга во всех номерах — «Все номера» и гости всех номеров", !bf.requestLevel && serviceLineDetail(bf, 2, 2).startsWith("Все номера") && bf.guests === 2, serviceLineDetail(bf, 2, 2));
  check("сводка складывается в сумму услуг", lines.reduce((sum, line) => sum + line.amount, 0) === totals.servicesAmount);
}

console.log(failures === 0 ? `Правила черновика: все ${total} проверок прошли.` : `Провалов: ${failures} из ${total}.`);
process.exit(failures === 0 ? 0 : 1);
