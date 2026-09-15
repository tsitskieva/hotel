import { siteConfig } from "@/config/site.config";
import { freeUnitsForStay } from "@/lib/availability";
import { getBookedRanges } from "@/lib/db/bookings";
import { calculateTotal, nightsBetween } from "@/lib/pricing";
import type { Room } from "@/types";

export type StayError =
  | "unknown_room"
  | "unknown_service"
  | "invalid_dates"
  | "past_date"
  | "too_many_guests"
  | "unavailable";

/** HTTP-статус ответа: занятость — конфликт с чужими бронями, остальное — неверный запрос */
export function stayErrorStatus(error: StayError): 400 | 409 {
  return error === "unavailable" ? 409 : 400;
}

export interface StayRequest {
  roomId: string;
  checkIn: string;
  checkOut: string;
  guests: number;
  upsellIds: string[];
}

export type StayQuote = { ok: true; room: Room; totalPrice: number } | { ok: false; error: StayError };

/**
 * Верхняя граница срока: проверка свободных номеров перебирает ночи, и запрос с выездом
 * «через сто лет» не должен заставлять сервер считать миллионы дат.
 */
export const MAX_STAY_NIGHTS = 180;

/**
 * Серверная проверка и расчёт проживания — одна для формы на сайте, ручного создания и
 * редактирования брони в админке, поэтому правила у них не расходятся. Цена считается здесь
 * заново, клиенту не доверяем.
 *
 * Проверка свободных номеров и последующая запись брони выполняются синхронно, без await между
 * ними: в одном процессе Node две брони не могут одновременно пройти проверку на последний номер.
 */
export function quoteStay(
  stay: StayRequest,
  options: { notBefore?: string; excludeBookingId?: number } = {}
): StayQuote {
  const room = siteConfig.rooms.find((r) => r.id === stay.roomId);
  if (!room) return { ok: false, error: "unknown_room" };

  const services = siteConfig.services.filter((s) => stay.upsellIds.includes(s.id));
  if (services.length !== new Set(stay.upsellIds).size) return { ok: false, error: "unknown_service" };

  const nights = nightsBetween(stay.checkIn, stay.checkOut);
  if (stay.checkIn >= stay.checkOut || nights > MAX_STAY_NIGHTS) return { ok: false, error: "invalid_dates" };
  if (options.notBefore && stay.checkIn < options.notBefore) return { ok: false, error: "past_date" };
  if (stay.guests > room.capacity) return { ok: false, error: "too_many_guests" };

  const ranges = getBookedRanges(room.id, options.excludeBookingId);
  if (freeUnitsForStay(ranges, room.unitsCount, stay.checkIn, stay.checkOut) === 0) {
    return { ok: false, error: "unavailable" };
  }

  const totalPrice = calculateTotal({
    pricePerNight: room.pricePerNight,
    nights,
    guests: stay.guests,
    services,
  });

  return { ok: true, room, totalPrice };
}
