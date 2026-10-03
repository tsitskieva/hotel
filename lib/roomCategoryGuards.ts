import type { DateRange } from "@/types";

/**
 * Расчёт для защиты уменьшения числа номеров категории (задача 20, этап 6). Чистая функция без
 * БД; записи, которые держат номер, выбирает lib/db/rooms.ts по правилу lib/roomHold.ts.
 * lib/availability.ts и lib/bookingQuote.ts не меняются: это проверка правки категории, а не
 * заявки.
 *
 * Номеров нужно не меньше, чем записей в самую загруженную ночь, начиная с «сегодня» отеля и
 * до последнего выезда среди записей. Окно задают сами записи — искусственного горизонта нет:
 * бронь через два года тоже учитывается. Прошлые ночи не считаются: незакрытая старая бронь
 * не должна навсегда запрещать уменьшение.
 */

export interface PeakLoad {
  /** Сколько записей держат номер в самую загруженную ночь; 0 — записей нет */
  load: number;
  /** Первая такая ночь (ГГГГ-ММ-ДД); null — записей нет */
  night: string | null;
}

export function peakLoadFrom(ranges: DateRange[], fromNight: string): PeakLoad {
  // Проход по событиям: +1 в первую учитываемую ночь записи, −1 в день выезда. Ночь `date`
  // занята теми, у кого заезд не позже неё и выезд позже — поэтому события одного дня
  // складываются до подсчёта, и выезд освобождает ночь для заезда в тот же день.
  const deltas = new Map<string, number>();
  for (const { checkIn, checkOut } of ranges) {
    if (checkOut <= fromNight) continue;
    const start = checkIn > fromNight ? checkIn : fromNight;
    if (start >= checkOut) continue;
    deltas.set(start, (deltas.get(start) ?? 0) + 1);
    deltas.set(checkOut, (deltas.get(checkOut) ?? 0) - 1);
  }

  let current = 0;
  const peak: PeakLoad = { load: 0, night: null };
  for (const date of [...deltas.keys()].sort()) {
    current += deltas.get(date)!;
    if (current > peak.load) {
      peak.load = current;
      peak.night = date;
    }
  }
  return peak;
}
