import { shiftDays } from "@/lib/dates";

/**
 * Правила выбора дат проживания в календаре (задача 11, этап 3) — без React и без `Date`: даты
 * здесь строки «ГГГГ-ММ-ДД», арифметика через `shiftDays`. Календарь только показывает эти
 * правила; настоящую проверку делает сервер (`stayDatesBlocker`, `lib/bookingQuote.ts`) теми же
 * границами: заезд не раньше `notBefore`, выезд не позже `notAfter`, не больше `maxNights` ночей.
 *
 * У отеля день и ночь — разные вещи. Занятая ночь 6→7 запрещает ЗАЕЗД 6-го, но не ВЫЕЗД 6-го,
 * поэтому недоступность зависит от того, что гость выбирает сейчас: заезд или выезд.
 */
export interface StayCalendarRules {
  /** Первый день, который можно выбрать заездом («сегодня» отеля) */
  notBefore: string;
  /** Последний день, который можно выбрать выездом (горизонт бронирования) */
  notAfter: string;
  maxNights: number;
  /** Ночи (дата начала ночи), в которые категория занята полностью, по возрастанию */
  blockedNights?: readonly string[];
  /** Заезд не меняется (гость уже заехал) — выбирается только выезд */
  fixedCheckIn?: boolean;
  /**
   * Даты существующей заявки. Сервер не требует «не в прошлом» и «не за горизонтом» от дат,
   * которые при правке не изменились, поэтому календарь тоже позволяет оставить их как есть.
   */
  keep?: { checkIn: string; checkOut: string };
}

export interface StaySelection {
  checkIn: string | null;
  checkOut: string | null;
}

export type StayStage = "checkIn" | "checkOut" | "done";

/** Выбор выезда идёт, когда заезд есть, а выезда ещё нет (или заезд зафиксирован) */
export function stayStage({ checkIn, checkOut }: StaySelection): StayStage {
  if (checkIn && !checkOut) return "checkOut";
  if (checkIn && checkOut) return "done";
  return "checkIn";
}

function firstBlockedNight(rules: StayCalendarRules, from: string): string | null {
  return rules.blockedNights?.find((night) => night >= from) ?? null;
}

export type CheckOutLimitReason = "blocked" | "maxNights" | "horizon";

/** Самый поздний выезд при этом заезде и что именно его ограничивает */
export function checkOutLimit(
  rules: StayCalendarRules,
  checkIn: string
): { date: string; reason: CheckOutLimitReason } {
  const byNights = shiftDays(checkIn, rules.maxNights);
  const blocked = firstBlockedNight(rules, checkIn);
  let limit = { date: byNights, reason: "maxNights" as CheckOutLimitReason };
  if (rules.notAfter <= limit.date) limit = { date: rules.notAfter, reason: "horizon" };
  // Выезд в день первой занятой ночи законен: эту ночь гость не занимает
  if (blocked && blocked <= limit.date) limit = { date: blocked, reason: "blocked" };
  // Заявка, принятая до правил, правится без изменения дат — её выезд остаётся допустимым
  if (rules.keep && rules.keep.checkIn === checkIn && rules.keep.checkOut > limit.date) {
    limit = { date: rules.keep.checkOut, reason: limit.reason };
  }
  return limit;
}

/** Последний день, который можно выбрать заездом: после него не остаётся ни одной ночи */
function lastCheckIn(rules: StayCalendarRules): string {
  return shiftDays(rules.notAfter, -1);
}

function canStartAt(rules: StayCalendarRules, day: string): boolean {
  if (rules.keep && day === rules.keep.checkIn) return true;
  if (day < rules.notBefore || day > lastCheckIn(rules)) return false;
  return !rules.blockedNights?.includes(day);
}

/** Нельзя ли выбрать этот день при текущем выборе (то, что календарь рисует недоступным) */
export function isDayDisabled(rules: StayCalendarRules, selection: StaySelection, day: string): boolean {
  const { checkIn } = selection;
  if (rules.fixedCheckIn && checkIn) {
    return day <= checkIn || day > checkOutLimit(rules, checkIn).date;
  }
  if (stayStage(selection) === "checkOut" && checkIn && day > checkIn) {
    return day > checkOutLimit(rules, checkIn).date;
  }
  return !canStartAt(rules, day);
}

/**
 * Что станет выбором после щелчка по дню; null — щелчок ничего не меняет. Выезд ставится, только
 * когда заезд уже есть, а день позже него. Любой другой щелчок (первый, по готовому диапазону,
 * раньше заезда) начинает выбор заново; щелчок по самому заезду оставляет его выбранным: выезда в
 * тот же день не бывает.
 */
export function nextSelection(rules: StayCalendarRules, selection: StaySelection, day: string): StaySelection | null {
  if (isDayDisabled(rules, selection, day)) return null;
  const { checkIn } = selection;
  if (rules.fixedCheckIn && checkIn) return { checkIn, checkOut: day };
  if (stayStage(selection) === "checkOut" && checkIn && day > checkIn) return { checkIn, checkOut: day };
  return { checkIn: day, checkOut: null };
}

/**
 * Месяцы, которыми можно листать: от месяца первого допустимого дня до месяца последнего
 * допустимого выезда. Месяц существующей заявки с прошлой датой входит, чтобы её было видно.
 */
export function navigableMonths(rules: StayCalendarRules): { first: string; last: string } {
  const earliest = rules.keep && rules.keep.checkIn < rules.notBefore ? rules.keep.checkIn : rules.notBefore;
  const latest = rules.keep && rules.keep.checkOut > rules.notAfter ? rules.keep.checkOut : rules.notAfter;
  return { first: earliest.slice(0, 7), last: latest.slice(0, 7) };
}
