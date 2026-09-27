import { hotelDayStart, hotelInstant, toSqliteTimestamp } from "@/lib/dates";
import {
  computeRequestHold,
  holdExtensionBlocker,
  parseSchedule,
  suggestedHoldExtension,
  type ProcessingSchedule,
} from "@/lib/roomHold";

/**
 * Проверка правила удержания номера по заявке — раздел 9.1 файла состояния проекта.
 *
 * Таблица из 9.1 закодирована здесь ожидаемыми значениями: скрипт прогоняет правило на этих
 * моментах и сравнивает результат. База не нужна, дата фиксированная — результат
 * воспроизводим и не зависит ни от часов машины, ни от пояса сервера.
 *
 *   npm run check:hold
 *
 * Проверяются две вещи, которые правило обязано разводить:
 *   — до какого момента заявка держит номер (`until`);
 *   — какой текст увидит гость (`withinResponseTime`): обещание «свяжемся в течение срока
 *     ответа» правда только тогда, когда весь ближайший срок ответа — рабочее время.
 *     При круглосуточном разборе перерыва в работе нет, и заявка в 23:00 держит номер до
 *     конца следующих суток, но гостю обещается обычный срок ответа, а не «завтра после 00:00».
 */

/** Сутки, на которых ставятся опыты. Обычный день без переходов на летнее время. */
const DAY = "2026-09-21";
const NEXT_DAY = "2026-09-22";
const DAY_AFTER_NEXT = "2026-09-23";

interface Expectation {
  /** Настенное время отеля, когда пришла заявка */
  at: string;
  /** Ожидаемый срок удержания: дата и настенное время («00:00» — начало суток) */
  holdOn: string;
  holdAt: string;
  /** Ожидаемое начало окна, в котором администратор возьмётся за заявку */
  replyOn: string;
  replyAt: string;
  /** Ожидается ли обещание «ответим в течение срока ответа» */
  withinResponseTime: boolean;
  what: string;
}

interface Scenario {
  name: string;
  schedule: ProcessingSchedule;
  cases: Expectation[];
}

function instantAt(isoDate: string, clock: string): Date {
  const [hour, minute] = clock.split(":").map(Number);
  // Полночь — через начало суток: в поясе, переводящем часы ровно в полночь, её может
  // не существовать (см. lib/dates.ts). Ровно так же считает границы окна сам lib/roomHold.ts.
  return hour === 0 && minute === 0 ? hotelDayStart(isoDate) : hotelInstant(isoDate, hour, minute);
}

const SCENARIOS: Scenario[] = [
  {
    name: "Демо-настройка 9.1: окно 09:00–21:00, срок ответа 2 ч.",
    schedule: parseSchedule({ processingWindow: { start: "09:00", end: "21:00" }, responseHours: 2 }),
    cases: [
      // Пять строк таблицы из раздела 9.1
      { at: "10:00", holdOn: DAY, holdAt: "21:00", replyOn: DAY, replyAt: "09:00", withinResponseTime: true, what: "обычный случай внутри окна" },
      { at: "18:30", holdOn: DAY, holdAt: "21:00", replyOn: DAY, replyAt: "09:00", withinResponseTime: true, what: "до конца окна остаётся больше порога" },
      { at: "19:30", holdOn: NEXT_DAY, holdAt: "21:00", replyOn: NEXT_DAY, replyAt: "09:00", withinResponseTime: false, what: "остаётся меньше порога, переносится" },
      { at: "23:40", holdOn: NEXT_DAY, holdAt: "21:00", replyOn: NEXT_DAY, replyAt: "09:00", withinResponseTime: false, what: "заявка после закрытия окна" },
      { at: "03:00", holdOn: DAY, holdAt: "21:00", replyOn: DAY, replyAt: "09:00", withinResponseTime: false, what: "окно сегодня ещё не открывалось" },

      // Границы: «не меньше срока ответа» — нестрогое сравнение
      { at: "09:00", holdOn: DAY, holdAt: "21:00", replyOn: DAY, replyAt: "09:00", withinResponseTime: true, what: "ровно открытие окна" },
      { at: "19:00", holdOn: DAY, holdAt: "21:00", replyOn: DAY, replyAt: "09:00", withinResponseTime: true, what: "остаётся ровно срок ответа" },
      { at: "19:01", holdOn: NEXT_DAY, holdAt: "21:00", replyOn: NEXT_DAY, replyAt: "09:00", withinResponseTime: false, what: "минутой позже — уже следующее окно" },
      { at: "21:00", holdOn: NEXT_DAY, holdAt: "21:00", replyOn: NEXT_DAY, replyAt: "09:00", withinResponseTime: false, what: "ровно закрытие окна" },
    ],
  },
  {
    name: "Круглосуточный разбор: окно 00:00–24:00, срок ответа 2 ч.",
    schedule: parseSchedule({ processingWindow: { start: "00:00", end: "24:00" }, responseHours: 2 }),
    cases: [
      { at: "10:00", holdOn: NEXT_DAY, holdAt: "00:00", replyOn: DAY, replyAt: "00:00", withinResponseTime: true, what: "середина суток" },
      // Срок удержания переносится на следующие сутки — но перерыва в работе нет, и гостю
      // обещается обычный срок ответа, а не «завтра после 00:00».
      { at: "23:00", holdOn: DAY_AFTER_NEXT, holdAt: "00:00", replyOn: NEXT_DAY, replyAt: "00:00", withinResponseTime: true, what: "до конца суток меньше порога, работа без перерыва" },
      { at: "03:00", holdOn: NEXT_DAY, holdAt: "00:00", replyOn: DAY, replyAt: "00:00", withinResponseTime: true, what: "ночь — тоже рабочее время" },
    ],
  },
];

const stamp = (instant: Date) => instant.toISOString();

let failures = 0;

for (const scenario of SCENARIOS) {
  console.log(`\n${scenario.name}`);
  console.log("─".repeat(scenario.name.length));

  for (const expectation of scenario.cases) {
    const now = instantAt(DAY, expectation.at);
    const hold = computeRequestHold(now, scenario.schedule);

    const expectedUntil = instantAt(expectation.holdOn, expectation.holdAt);
    const expectedReply = instantAt(expectation.replyOn, expectation.replyAt);
    const problems: string[] = [];

    if (stamp(hold.until) !== stamp(expectedUntil)) {
      problems.push(`держится до ${stamp(hold.until)}, ожидалось ${stamp(expectedUntil)}`);
    }
    if (stamp(hold.replyWindowStart) !== stamp(expectedReply)) {
      problems.push(`окно ответа с ${stamp(hold.replyWindowStart)}, ожидалось ${stamp(expectedReply)}`);
    }
    if (hold.withinResponseTime !== expectation.withinResponseTime) {
      problems.push(
        `текст «${hold.withinResponseTime ? "в течение срока ответа" : "после начала окна"}», ` +
          `ожидался «${expectation.withinResponseTime ? "в течение срока ответа" : "после начала окна"}»`
      );
    }

    const mark = problems.length === 0 ? "PASS" : "FAIL";
    const holdLabel = `${expectation.holdAt} ${expectation.holdOn === DAY ? "в тот же день" : expectation.holdOn}`;
    console.log(`  ${mark}  ${expectation.at.padEnd(5)} → ${holdLabel.padEnd(22)} ${expectation.what}`);
    for (const problem of problems) console.log(`        ${problem}`);
    if (problems.length > 0) failures++;
  }
}

// ── Продление удержания администратором (задача 6) ─────────────────────────────
//
// Предлагаемый срок — правило 9.1 от «позже из сейчас и текущего срока», не дальше последней
// минуты дня заезда; отказы — срок в прошлом, не позже текущего, позже конца дня заезда.

const PREV_DAY = "2026-09-20";
const DEMO = SCENARIOS[0].schedule;
const ROUND_THE_CLOCK = SCENARIOS[1].schedule;
const at = (isoDate: string, clock: string) => toSqliteTimestamp(instantAt(isoDate, clock));

interface SuggestionCase {
  what: string;
  schedule: ProcessingSchedule;
  holdUntil: string | null;
  checkIn: string;
  now: Date;
  /** Ожидаемое предложение; null — продлевать некуда */
  expected: Date | null;
}

const SUGGESTIONS: SuggestionCase[] = [
  { what: "действующий срок 21:00 → 21:00 завтра", schedule: DEMO, holdUntil: at(DAY, "21:00"), checkIn: "2026-09-26", now: instantAt(DAY, "10:00"), expected: instantAt(NEXT_DAY, "21:00") },
  { what: "истёк вчера, сейчас 10:00 → 21:00 сегодня", schedule: DEMO, holdUntil: at(PREV_DAY, "21:00"), checkIn: "2026-09-26", now: instantAt(DAY, "10:00"), expected: instantAt(DAY, "21:00") },
  { what: "истёк, до конца окна меньше срока ответа → 21:00 завтра", schedule: DEMO, holdUntil: at(PREV_DAY, "21:00"), checkIn: "2026-09-26", now: instantAt(DAY, "20:00"), expected: instantAt(NEXT_DAY, "21:00") },
  { what: "срок не задан, сейчас 10:00 → 21:00 сегодня", schedule: DEMO, holdUntil: null, checkIn: "2026-09-26", now: instantAt(DAY, "10:00"), expected: instantAt(DAY, "21:00") },
  { what: "заезд завтра — правило укладывается в предел", schedule: DEMO, holdUntil: at(DAY, "21:00"), checkIn: NEXT_DAY, now: instantAt(DAY, "10:00"), expected: instantAt(NEXT_DAY, "21:00") },
  { what: "заезд сегодня — упор в предел, 23:59 сегодня", schedule: DEMO, holdUntil: at(DAY, "21:00"), checkIn: DAY, now: instantAt(DAY, "10:00"), expected: instantAt(DAY, "23:59") },
  { what: "уже продлено до 23:59 дня заезда — некуда", schedule: DEMO, holdUntil: at(DAY, "23:59"), checkIn: DAY, now: instantAt(DAY, "22:00"), expected: null },
  { what: "заезд вчера — некуда", schedule: DEMO, holdUntil: at(PREV_DAY, "21:00"), checkIn: PREV_DAY, now: instantAt(DAY, "10:00"), expected: null },
  { what: "круглосуточно: срок 24:00 → 24:00 следующих суток", schedule: ROUND_THE_CLOCK, holdUntil: at(NEXT_DAY, "00:00"), checkIn: "2026-09-26", now: instantAt(DAY, "10:00"), expected: hotelDayStart(DAY_AFTER_NEXT) },
];

interface BlockerCase {
  what: string;
  holdUntil: string | null;
  until: Date;
  expected: ReturnType<typeof holdExtensionBlocker>;
}

// Срок 21:00 сегодня, заезд 23 сентября, сейчас 10:00: предел — 00:00 24 сентября
const BLOCKERS: BlockerCase[] = [
  { what: "раньше «сейчас»", holdUntil: at(DAY, "21:00"), until: instantAt(DAY, "09:00"), expected: "hold_in_past" },
  { what: "ровно «сейчас»", holdUntil: at(DAY, "21:00"), until: instantAt(DAY, "10:00"), expected: "hold_in_past" },
  { what: "в будущем, но раньше текущего срока", holdUntil: at(DAY, "21:00"), until: instantAt(DAY, "20:00"), expected: "hold_not_later" },
  { what: "ровно текущий срок", holdUntil: at(DAY, "21:00"), until: instantAt(DAY, "21:00"), expected: "hold_not_later" },
  { what: "минутой позже текущего срока", holdUntil: at(DAY, "21:00"), until: instantAt(DAY, "21:01"), expected: null },
  { what: "23:59 дня заезда", holdUntil: at(DAY, "21:00"), until: instantAt(DAY_AFTER_NEXT, "23:59"), expected: null },
  { what: "ровно конец дня заезда (предел)", holdUntil: at(DAY, "21:00"), until: hotelDayStart("2026-09-24"), expected: null },
  { what: "минутой позже конца дня заезда", holdUntil: at(DAY, "21:00"), until: instantAt("2026-09-24", "00:01"), expected: "hold_after_check_in" },
  { what: "срок не задан — достаточно позже «сейчас»", holdUntil: null, until: instantAt(DAY, "11:00"), expected: null },
];

console.log("\nПродление удержания: предлагаемый срок");
console.log("──────────────────────────────────────");
for (const item of SUGGESTIONS) {
  const got = suggestedHoldExtension({ holdUntil: item.holdUntil, checkIn: item.checkIn }, item.now, item.schedule);
  const ok = (got === null ? null : stamp(got)) === (item.expected === null ? null : stamp(item.expected));
  console.log(`  ${ok ? "PASS" : "FAIL"}  ${item.what}`);
  if (!ok) {
    console.log(`        получено ${got ? stamp(got) : "null"}, ожидалось ${item.expected ? stamp(item.expected) : "null"}`);
    failures++;
  }
}

console.log("\nПродление удержания: отказы (срок 21:00, заезд 23 сентября, сейчас 10:00)");
console.log("─────────────────────────────────────────────────────────────────────────");
const blockerNow = instantAt(DAY, "10:00");
for (const item of BLOCKERS) {
  const got = holdExtensionBlocker({ holdUntil: item.holdUntil, checkIn: DAY_AFTER_NEXT }, item.until, blockerNow);
  const ok = got === item.expected;
  console.log(`  ${ok ? "PASS" : "FAIL"}  ${item.what} → ${got ?? "можно"}`);
  if (!ok) {
    console.log(`        ожидалось ${item.expected ?? "можно"}`);
    failures++;
  }
}

console.log(
  failures === 0
    ? "\nВсе случаи из раздела 9.1 и правила продления сходятся."
    : `\nРасхождений: ${failures}. Правило удержания не соответствует разделу 9.1.`
);
process.exit(failures === 0 ? 0 : 1);
