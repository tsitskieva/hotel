import { hotelToday, shiftDays, shiftYears } from "@/lib/dates";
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
 * lib/bookingQuote.ts, потому что предел называет гостю и форма в браузере. Одна для гостя и
 * администратора (задача 11: год).
 */
export const MAX_STAY_NIGHTS = 365;

/**
 * Горизонт бронирования (задача 11): все ночи проживания — не дальше двух лет от «сегодня»
 * отеля, то есть выезд не позже той же даты через два года. Граница скользит вместе с
 * «сегодня». Одна для заявки с сайта и для администратора (решение после ручной проверки
 * этапа 2).
 */
export const BOOKING_HORIZON_YEARS = 2;

/** Последний допустимый день выезда при «сегодня» отеля `today` */
export function bookingHorizonEnd(today: string): string {
  return shiftYears(today, BOOKING_HORIZON_YEARS);
}

/**
 * Даты, в которых можно принять новое проживание: заезд не раньше `notBefore`, выезд не позже
 * `notAfter`. Одна граница для заявки с сайта, ручной заявки администратора, наличия по
 * категориям и ближайших дат; правка заявки проверяет те же границы у изменённых дат.
 */
export function bookingWindow(now: Date = new Date()): { notBefore: string; notAfter: string } {
  const today = hotelToday(now);
  return { notBefore: today, notAfter: bookingHorizonEnd(today) };
}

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
