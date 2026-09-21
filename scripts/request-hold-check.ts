import { hotelDayStart, hotelInstant } from "@/lib/dates";
import { computeRequestHold, parseSchedule, type ProcessingSchedule } from "@/lib/roomHold";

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

console.log(
  failures === 0
    ? "\nВсе случаи из раздела 9.1 сходятся."
    : `\nРасхождений: ${failures}. Правило удержания не соответствует разделу 9.1.`
);
process.exit(failures === 0 ? 0 : 1);
