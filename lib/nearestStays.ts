import { siteConfig } from "@/config/site.config";
import { stayBlocker } from "@/lib/bookingQuote";
import { bookingWindow } from "@/lib/availability";
import { shiftDays } from "@/lib/dates";
import { getBookedRanges } from "@/lib/db/bookings";
import { calculateRoomTotal, nightsBetween } from "@/lib/pricing";
import { getActiveRooms } from "@/lib/rooms";
import type { DateRange, ResolvedRoom } from "@/types";

/**
 * Ближайшие свободные даты той же длины, когда на выбранные даты категория (или весь отель)
 * занята. Раздел «Этап 2» задачи 16 плана правок.
 *
 * Правило — ровно то, по которому принимается заявка: каждый вариант проходит stayBlocker
 * (lib/bookingQuote.ts) — продажа категории, прошлое по «сегодня» отеля, вместимость, свободные
 * номера по каждой ночи с учётом удержания заявок. Второго правила занятости здесь нет, только
 * перебор кандидатов. Найденные даты — предварительные, как любое наличие до подтверждения.
 *
 * Скорость: брони каждой категории читаются из базы один раз на запрос, дальше варианты
 * проверяются в памяти. Кандидатов не больше 2 × searchDays.
 */

export interface NearestStay {
  checkIn: string;
  checkOut: string;
}

export interface NearestAnyStay extends NearestStay {
  /** Самая низкая предварительная стоимость проживания без услуг среди свободных категорий */
  fromTotal: number;
}

export interface NearestStaysResult {
  /**
   * Варианты для категорий, занятых на запрошенные даты (подходящих по вместимости). Ключа нет —
   * категория свободна или не подходит; пустой список — в окне поиска ничего не нашлось.
   */
  byRoom: Record<string, NearestStay[]>;
  /**
   * Даты, когда свободна хотя бы одна подходящая категория, — только при поиске по всему отелю
   * и только если на запрошенные даты не свободна ни одна. null — не нужно; пустой список —
   * ничего не нашлось.
   */
  anyRoom: NearestAnyStay[] | null;
}

/**
 * Заезды-кандидаты: сдвиги на ±1…±searchDays от запрошенного, по возрастанию сдвига, при равном —
 * сначала более ранний. Раньше «сегодня» отеля — нельзя; сами запрошенные даты не предлагаются.
 */
export function candidateCheckIns(checkIn: string, today: string, searchDays: number): string[] {
  const result: string[] = [];
  for (let shift = 1; shift <= searchDays; shift++) {
    for (const day of [shiftDays(checkIn, -shift), shiftDays(checkIn, shift)]) {
      if (day >= today) result.push(day);
    }
  }
  return result;
}

const byCheckIn = (a: NearestStay, b: NearestStay) => (a.checkIn < b.checkIn ? -1 : a.checkIn > b.checkIn ? 1 : 0);

export function findNearestStays({
  checkIn,
  checkOut,
  guests,
  roomId,
  now = new Date(),
  settings = siteConfig.booking.nearestDates,
}: {
  checkIn: string;
  checkOut: string;
  /** Состав гостей; `null` — неизвестен: вместимость не проверяется, ищем по датам и занятости */
  guests: number | null;
  /** Только эта категория — иначе все в продаже */
  roomId?: string;
  now?: Date;
  settings?: { searchDays: number; maxOptions: number };
}): NearestStaysResult {
  // Граница заявки с сайта: прошлое и горизонт (задача 11) — предложенные даты заявка примет
  const window = bookingWindow(now);
  const today = window.notBefore;
  const nights = nightsBetween(checkIn, checkOut);
  const rooms = getActiveRooms().filter((room) => !roomId || room.id === roomId);

  // Брони категории — один раз на запрос; stayBlocker получает их из памяти
  const rangesCache = new Map<string, DateRange[]>();
  const rangesOf = (room: ResolvedRoom) => () => {
    let ranges = rangesCache.get(room.id);
    if (!ranges) {
      ranges = getBookedRanges(room.id, { now });
      rangesCache.set(room.id, ranges);
    }
    return ranges;
  };
  const fits = (room: ResolvedRoom, stay: NearestStay) =>
    stayBlocker(room, { ...stay, guests }, rangesOf(room), window) === null;

  const requested = { checkIn, checkOut };
  const candidates = candidateCheckIns(checkIn, today, settings.searchDays).map((day) => ({
    checkIn: day,
    checkOut: shiftDays(day, nights),
  }));

  const byRoom: Record<string, NearestStay[]> = {};
  for (const room of rooms) {
    // Другие даты помогают, только если причина — занятость: малой категории или снятой
    // с продажи они ничего не дадут
    const reason = stayBlocker(room, { ...requested, guests }, rangesOf(room), window);
    if (reason !== "unavailable") continue;

    const found: NearestStay[] = [];
    for (const stay of candidates) {
      if (found.length >= settings.maxOptions) break;
      if (fits(room, stay)) found.push(stay);
    }
    byRoom[room.id] = found.sort(byCheckIn);
  }

  // Общий список нужен сообщению «всё занято» — только при поиске по всему отелю
  let anyRoom: NearestAnyStay[] | null = null;
  if (!roomId && !rooms.some((room) => fits(room, requested))) {
    anyRoom = [];
    for (const stay of candidates) {
      if (anyRoom.length >= settings.maxOptions) break;
      const free = rooms.filter((room) => fits(room, stay));
      if (free.length === 0) continue;
      const fromTotal = Math.min(
        ...free.map((room) => calculateRoomTotal({ pricePerNight: room.pricePerNight, nights }))
      );
      anyRoom.push({ ...stay, fromTotal });
    }
    anyRoom.sort(byCheckIn);
  }

  return { byRoom, anyRoom };
}
