import {
  addBlock,
  bookingQueryString,
  canAddAny,
  canProceedFromGuests,
  capacitySummary,
  distribution,
  draftReducer,
  exceedsOnlineLimit,
  guestAddBlock,
  guestsIssues,
  initialDraft,
  parseBookingQuery,
  restoreBlock,
  roomsIssues,
  type DraftAction,
  type DraftAvailability,
  type DraftContext,
  type DraftState,
  type DraftStay,
} from "@/lib/bookingDraft";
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
 * номере; один номер заполняется сам; убранный номер с гостями не теряется молча; смена дат и
 * гостей ничего не переписывает, а несовпадение называется; адрес читается строго; подборка
 * из каталога переживает адрес и не трогает счётчики.
 * Любой провал — код 1.
 */

const CATEGORIES = [
  { id: "standard", capacity: 2, units: 5 },
  { id: "panorama", capacity: 2, units: 3 },
  { id: "lux", capacity: 3, units: 2 },
] as const;

const STAY: DraftStay = { checkIn: "2026-11-10", checkOut: "2026-11-13", adults: 2, children: 0 };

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
const ids = (state: DraftState) => state.rooms.map((room) => room.roomId);

// ── 1. «+»: у каждой блокировки своя причина, а не молчание ──────────────────────────────────

{
  const ctx = ctxOf(FREE);
  const empty = initialDraft(STAY);
  check("свободная категория добавляется", addBlock(empty, ctx, "standard") === null);

  check("нет дат — причина no_dates", addBlock(empty, ctxOf({ status: "idle" }), "standard")?.code === "no_dates");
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
}

// ── 2. Лимит 5 номеров ───────────────────────────────────────────────────────────────────────

{
  const ctx = ctxOf(ready({ standard: 9, panorama: 9, lux: 9 }));
  let state = initialDraft({ ...STAY, adults: 5 });
  for (let i = 0; i < 5; i += 1) state = run(state, add("standard", ctx));
  check("пять номеров набираются", state.rooms.length === 5);
  const block = addBlock(state, ctx, "standard");
  check("шестой — max_rooms с числом 5", block?.code === "max_rooms" && block.max === 5, block);
  check("предел действует и на другие категории", addBlock(state, ctx, "lux")?.code === "max_rooms");
  check("редьюсер не добавляет шестой", run(state, add("lux", ctx)) === state);
  check("после «−» снова можно", addBlock(run(state, { type: "removeRoom", roomId: "standard" }), ctx, "lux") === null);

  // Остаток категории объясняется раньше общего предела: «свободно 1» точнее, чем «до 5»
  const tight = ctxOf(ready({ standard: 1, panorama: 9, lux: 9 }));
  let full = initialDraft({ ...STAY, adults: 5 });
  full = run(full, add("standard", tight));
  for (let i = 0; i < 4; i += 1) full = run(full, add("panorama", tight));
  check("при пределе и исчерпанной категории — причина по категории", addBlock(full, tight, "standard")?.code === "free_limit");
}

// ── 3. Вместимость выбранных номеров ─────────────────────────────────────────────────────────

{
  const ctx = ctxOf(FREE);
  const group = { ...STAY, adults: 4, children: 3 }; // 7 гостей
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
  check("не хватает — переход закрыт", run(short, { type: "goToGuests", ctx }).step === "rooms");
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
  const onlyOneAdult = { ...STAY, adults: 1, children: 2 }; // 3 гостя
  const state = run(initialDraft(onlyOneAdult), add("standard", ctx), add("standard", ctx)); // 2 номера, 1 взрослый
  const issue = roomsIssues(state, ctx).find((i) => i.code === "few_adults");
  check("взрослых меньше номеров — few_adults", issue?.code === "few_adults" && issue.adults === 1 && issue.rooms === 2, issue);
  check("и вперёд не пройти", run(state, { type: "goToGuests", ctx }).step === "rooms");
  check("«+» при этом не блокируется молча: объясняет проблема, а не запрет", addBlock(state, ctx, "panorama") === null);
  check("один номер на одного взрослого — можно", roomsIssues(run(initialDraft(onlyOneAdult), add("lux", ctx)), ctx).length === 0);
}

// ── 6. Шаг 2: один номер заполняется сам, несколько — гость распределяет ────────────────────

{
  const ctx = ctxOf(FREE);
  const stay = { ...STAY, adults: 2, children: 1 };

  const single = run(initialDraft(stay), add("lux", ctx), { type: "goToGuests", ctx });
  check("один номер: перешли на шаг гостей", single.step === "guests");
  check("один номер: все гости в нём", single.rooms[0].adults === 2 && single.rooms[0].children === 1, single.rooms);
  check("один номер: распределено всё, можно идти дальше", canProceedFromGuests(single, ctx), guestsIssues(single, ctx));

  let multi = run(initialDraft(stay), add("standard", ctx), add("standard", ctx), { type: "goToGuests", ctx });
  check("два номера: пустые", multi.rooms.every((room) => room.adults === 0 && room.children === 0));
  const left = distribution(multi);
  check("два номера: осталось 2 взрослых и 1 ребёнок", left.remainingAdults === 2 && left.remainingChildren === 1, left);
  check("пока не распределено — дальше нельзя", !canProceedFromGuests(multi, ctx));

  const [a, b] = multi.rooms.map((room) => room.key);
  const inc = (key: string, kind: "adults" | "children"): DraftAction => ({ type: "changeGuests", key, kind, delta: 1, ctx });
  multi = run(multi, inc(a, "adults"), inc(b, "adults"), inc(a, "children"));
  check("распределено точно — можно дальше", canProceedFromGuests(multi, ctx), guestsIssues(multi, ctx));

  // Вместимость номера нельзя превысить (standard: 2) — причина названа
  const full = multi.rooms.find((room) => room.key === a)!;
  check("номер заполнен: 1 взрослый + 1 ребёнок = 2", full.adults + full.children === 2);
  const roomFull = guestAddBlock(multi, ctx, a, "adults");
  check("«+» взрослого блокируется: нечего распределять (все 2 уже стоят)", roomFull?.code === "all_distributed", roomFull);
  check("редьюсер не превышает итог", run(multi, inc(a, "adults")) === multi);

  // Вместимость: больше гостей, чем мест в номере, не поставить даже когда остаток есть
  const crowd = run(
    initialDraft({ ...STAY, adults: 3, children: 0 }),
    add("standard", ctx),
    add("lux", ctx),
    { type: "goToGuests", ctx }
  );
  const standardKey = crowd.rooms.find((room) => room.roomId === "standard")!.key;
  let filled = run(crowd, inc(standardKey, "adults"), inc(standardKey, "adults"));
  const capBlock = guestAddBlock(filled, ctx, standardKey, "adults");
  check("в двухместный нельзя третьего: room_full или all_distributed", capBlock !== null, capBlock);
  filled = run(filled, inc(standardKey, "adults"));
  check("вместимость не превышена", filled.rooms.find((room) => room.key === standardKey)!.adults === 2);
  check("осталось распределить 1 взрослого", distribution(filled).remainingAdults === 1);

  // Взрослый в номере: ребёнок в номере без взрослого — проблема, дальше нельзя
  const lone = run(
    initialDraft({ ...STAY, adults: 2, children: 1 }),
    add("standard", ctx),
    add("standard", ctx),
    { type: "goToGuests", ctx }
  );
  const [x, y] = lone.rooms.map((room) => room.key);
  const noAdult = run(lone, inc(x, "adults"), inc(x, "adults"), inc(y, "children"));
  check("номер без взрослого помечен", guestsIssues(noAdult, ctx).some((i) => i.code === "room_no_adult" && i.key === y), guestsIssues(noAdult, ctx));
  check("и распределение с таким номером дальше не пускает", !canProceedFromGuests(noAdult, ctx));

  // «−» ниже нуля нет
  check("минус на нуле — без изменений", run(lone, { type: "changeGuests", key: x, kind: "adults", delta: -1, ctx }) === lone);
}

// ── 7. «−» и «Вернуть»: гости не пропадают молча ─────────────────────────────────────────────

{
  const ctx = ctxOf(FREE);
  const stay = { ...STAY, adults: 2, children: 0 };
  let state = run(initialDraft(stay), add("standard", ctx), add("standard", ctx), { type: "goToGuests", ctx });
  const [a, b] = state.rooms.map((room) => room.key);
  state = run(
    state,
    { type: "changeGuests", key: a, kind: "adults", delta: 1, ctx },
    { type: "changeGuests", key: b, kind: "adults", delta: 1, ctx },
    { type: "goToRooms" }
  );

  const afterRemove = run(state, { type: "removeRoom", roomId: "standard" });
  check("«−» убирает последний номер категории", afterRemove.rooms.length === 1 && afterRemove.rooms[0].key === a);
  check("номер с гостями лёг в «Вернуть»", afterRemove.removed.length === 1 && afterRemove.removed[0].key === b && afterRemove.removed[0].adults === 1);

  const restored = run(afterRemove, { type: "restoreRoom", ctx });
  check("«Вернуть» возвращает номер с теми же гостями", restored.rooms.length === 2 && restored.rooms[1].key === b && restored.rooms[1].adults === 1, restored.rooms);
  check("после возврата память пуста", restored.removed.length === 0);

  // Пустой номер уходит без следа: терять нечего
  const empties = run(initialDraft(stay), add("lux", ctx), { type: "removeRoom", roomId: "lux" });
  check("пустой номер не попадает в «Вернуть»", empties.removed.length === 0 && empties.rooms.length === 0);

  // Вернуть нельзя, если место занято: причина называется (то же правило, что у «+»)
  const crowded = ctxOf(ready({ standard: 1, panorama: 3, lux: 2 }));
  const blocked = run(afterRemove, add("standard", crowded));
  check("место занято другим номером — «Вернуть» заблокирован с причиной", restoreBlock(blocked, crowded)?.code === "free_limit", restoreBlock(blocked, crowded));
  check("заблокированный возврат не меняет состояние", run(blocked, { type: "restoreRoom", ctx: crowded }) === blocked);

  check("убрать, чего нет — без изменений", run(initialDraft(stay), { type: "removeRoom", roomId: "lux" }).rooms.length === 0);
  check("«Скрыть» забывает убранные", run(afterRemove, { type: "dismissRemoved" }).removed.length === 0);
}

// ── 8. Порядок номеров: категории по каталогу, внутри — по добавлению ───────────────────────

{
  const ctx = ctxOf(FREE);
  const state = run(initialDraft({ ...STAY, adults: 4 }), add("lux", ctx), add("standard", ctx), add("lux", ctx), add("standard", ctx));
  check("номера сгруппированы по каталогу", ids(state).join() === "standard,standard,lux,lux", ids(state));
}

// ── 9. Смена дат и гостей ничего не переписывает ──────────────────────────────────────────────

{
  const ctx = ctxOf(FREE);
  let state = run(initialDraft({ ...STAY, adults: 3, children: 1 }), add("standard", ctx), add("lux", ctx), { type: "goToGuests", ctx });
  const [a, b] = state.rooms.map((room) => room.key);
  state = run(
    state,
    { type: "changeGuests", key: a, kind: "adults", delta: 1, ctx },
    { type: "changeGuests", key: b, kind: "adults", delta: 1, ctx },
    { type: "changeGuests", key: b, kind: "adults", delta: 1, ctx },
    { type: "changeGuests", key: b, kind: "children", delta: 1, ctx }
  );
  check("исходное распределение верно", canProceedFromGuests(state, ctx), guestsIssues(state, ctx));

  // Гостей стало меньше: номера и их состав те же, распределено больше, чем нужно
  const fewer = run(state, { type: "setStay", stay: { ...state.stay, adults: 2 } });
  check("смена гостей не трогает номера", fewer.rooms === state.rooms);
  const excess = guestsIssues(fewer, ctx).find((i) => i.code === "remaining");
  check("лишний взрослый назван (−1)", excess?.code === "remaining" && excess.adults === -1 && excess.children === 0, excess);
  check("дальше нельзя, пока не исправлено", !canProceedFromGuests(fewer, ctx));

  // Гостей стало больше: осталось распределить
  const more = run(state, { type: "setStay", stay: { ...state.stay, children: 3 } });
  const rest = guestsIssues(more, ctx).find((i) => i.code === "remaining");
  check("больше гостей — осталось 2 ребёнка", rest?.code === "remaining" && rest.children === 2, rest);

  // Гостей стало больше вместимости выбранных номеров: на шаге 1 это «не хватает мест»
  const crowd = run(state, { type: "setStay", stay: { ...state.stay, adults: 5, children: 2 } });
  check("после роста группы названа нехватка мест", roomsIssues(crowd, ctx).some((i) => i.code === "capacity_short"), roomsIssues(crowd, ctx));
  check("категории при этом не заменены", ids(crowd).join() === "standard,lux");

  // Даты: свободного стало меньше, чем выбрано — категория помечена, выбор цел
  const fewFree = ctxOf(ready({ standard: 0, panorama: 3, lux: 2 }));
  const over = roomsIssues(state, fewFree).find((i) => i.code === "over_free");
  check("после смены дат категория без остатка помечена", over?.code === "over_free" && over.roomId === "standard" && over.free === 0, over);
  check("и пройти дальше с ней нельзя", !canProceedFromGuests(state, fewFree));
  check("выбор в черновике при этом цел", state.rooms.length === 2);

  const newDates = run(state, { type: "setStay", stay: { ...state.stay, checkIn: "2026-12-01", checkOut: "2026-12-04" } });
  check("смена дат не меняет номера и гостей", newDates.rooms === state.rooms);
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
  check("полный адрес читается", full.stay.checkIn === "2026-11-10" && full.stay.checkOut === "2026-11-13" && full.stay.adults === 3 && full.stay.children === 2 && full.roomId === "lux", full);

  check("нет дат — дат нет", parseBookingQuery({}).stay.checkIn === null);
  check("половина дат — дат нет", parseBookingQuery({ checkIn: "2026-11-10" }).stay.checkOut === null);
  check("выезд раньше заезда — дат нет", parseBookingQuery({ checkIn: "2026-11-13", checkOut: "2026-11-10" }).stay.checkIn === null);
  check("несуществующая дата — дат нет", parseBookingQuery({ checkIn: "2026-02-31", checkOut: "2026-03-04" }).stay.checkIn === null);
  check("мусор вместо даты — дат нет", parseBookingQuery({ checkIn: "завтра", checkOut: "послезавтра" }).stay.checkIn === null);
  check("прошлое остаётся: сервер объяснит", parseBookingQuery({ checkIn: "2020-01-01", checkOut: "2020-01-03" }).stay.checkIn === "2020-01-01");

  const guests = parseBookingQuery({ adults: "0", children: "-1" });
  check("взрослых 0 → 1, детей −1 → 0 по умолчанию", guests.stay.adults === 1 && guests.stay.children === 0, guests.stay);
  check("не число — по умолчанию", parseBookingQuery({ adults: "много" }).stay.adults === 1);
  check("предел гостей — как в zod (50)", parseBookingQuery({ adults: "500" }).stay.adults === 50);
  check("четыре цифры — не число", parseBookingQuery({ adults: "5000" }).stay.adults === 1);
  check("повторный параметр — первое значение", parseBookingQuery({ adults: ["4", "2"] }).stay.adults === 4);
  check("room пустой — нет", parseBookingQuery({ room: "" }).roomId === null);

  const query = bookingQueryString(full.stay, full.roomId);
  check("адрес собирается обратно", query === "checkIn=2026-11-10&checkOut=2026-11-13&adults=3&children=2&room=lux", query);
  check("без дат в адресе только гости", bookingQueryString({ ...STAY, checkIn: null, checkOut: null }) === "adults=2&children=0");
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

console.log(failures === 0 ? `Правила черновика: все ${total} проверок прошли.` : `Провалов: ${failures} из ${total}.`);
process.exit(failures === 0 ? 0 : 1);
