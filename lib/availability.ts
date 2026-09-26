import { shiftDays } from "@/lib/dates";
import type { DateRange } from "@/types";

/**
 * Правило вместимости типа номера — одно для сервера, формы на сайте и админки.
 * Модуль без зависимостей от БД: импортируется и на клиенте.
 *
 * Брони не привязаны к конкретному номеру, номера одного типа взаимозаменяемы. Поэтому новую
 * бронь можно принять, если в КАЖДУЮ её ночь занято меньше номеров, чем есть (unitsCount):
 * тогда номера всегда можно распределить так, чтобы гость прожил в одном номере весь срок
 * (так же их раскладывает шахматка — по дате заезда в первый освободившийся номер).
 * Считать просто число пересекающихся броней нельзя: длинная бронь поверх пяти коротких
 * подряд пересекается с пятью, хотя в любую ночь занят один номер.
 */

/**
 * Верхняя граница срока: проверка свободных номеров перебирает ночи, и запрос с выездом
 * «через сто лет» не должен заставлять сервер считать миллионы дат. Здесь, а не в
 * lib/bookingQuote.ts, потому что предел называет гостю и форма в браузере.
 */
export const MAX_STAY_NIGHTS = 180;

/** Следующий календарный день для даты ГГГГ-ММ-ДД */
export function addDay(isoDate: string): string {
  return shiftDays(isoDate, 1);
}

/** Ночи проживания: даты заезда включительно по дату выезда не включительно */
export function nightsOf(checkIn: string, checkOut: string): string[] {
  const nights: string[] = [];
  for (let night = checkIn; night < checkOut; night = addDay(night)) nights.push(night);
  return nights;
}

function covers(range: DateRange, night: string): boolean {
  return range.checkIn <= night && night < range.checkOut;
}

/** Сколько номеров занято в самую загруженную ночь запрошенного периода */
export function maxNightlyLoad(ranges: DateRange[], checkIn: string, checkOut: string): number {
  let max = 0;
  for (const night of nightsOf(checkIn, checkOut)) {
    const load = ranges.filter((range) => covers(range, night)).length;
    if (load > max) max = load;
  }
  return max;
}

/** Сколько номеров типа свободно на весь период — ноль, если хотя бы одна ночь занята полностью */
export function freeUnitsForStay(
  ranges: DateRange[],
  unitsCount: number,
  checkIn: string,
  checkOut: string
): number {
  return Math.max(0, unitsCount - maxNightlyLoad(ranges, checkIn, checkOut));
}

/** Ночи, в которые заняты все номера типа — их календарь на сайте не даёт выбрать */
export function fullyBookedNights(ranges: DateRange[], unitsCount: number): string[] {
  const load = new Map<string, number>();
  for (const range of ranges) {
    for (const night of nightsOf(range.checkIn, range.checkOut)) {
      load.set(night, (load.get(night) ?? 0) + 1);
    }
  }
  return [...load].filter(([, count]) => count >= unitsCount).map(([night]) => night);
}
