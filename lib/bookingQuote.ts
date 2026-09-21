import { freeUnitsForStay } from "@/lib/availability";
import { getBookedRanges } from "@/lib/db/bookings";
import { getServiceById } from "@/lib/db/services";
import { calculateTotal, nightsBetween } from "@/lib/pricing";
import { getRoomById } from "@/lib/rooms";
import type { ResolvedRoom } from "@/types";

export type StayError =
  | "unknown_room"
  | "unknown_service"
  | "invalid_dates"
  | "past_date"
  | "too_many_guests"
  | "unavailable"
  | "room_inactive"
  | "service_inactive";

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

export type StayQuote = { ok: true; room: ResolvedRoom; totalPrice: number } | { ok: false; error: StayError };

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
  options: {
    notBefore?: string;
    excludeBookingId?: number;
    /**
     * Новая бронь: номер и услуги должны сейчас предлагаться. При редактировании старой брони —
     * false: номер могли снять с продажи, а услугу убрать уже после того, как гость её выбрал,
     * и это не повод запретить правку дат.
     */
     requireActive?: boolean;
    /**
     * Момент, на который проверяется занятость: заявка держит номер только до своего срока
     * (lib/roomHold.ts). По умолчанию — сейчас; задаётся ради воспроизводимости снимка.
     */
    now?: Date;
  } = {}
): StayQuote {
  const requireActive = options.requireActive ?? true;

  // Цены берём из базы (lib/rooms.ts, lib/db/services.ts): администратор меняет их в админке,
  // и расчёт обязан совпадать с тем, что видит гость на сайте.
  const room = getRoomById(stay.roomId);
  if (!room) return { ok: false, error: "unknown_room" };
  if (requireActive && !room.isActive) return { ok: false, error: "room_inactive" };

  const services = [...new Set(stay.upsellIds)].map((id) => getServiceById(id));
  if (services.some((service) => !service)) return { ok: false, error: "unknown_service" };
  const selected = services.filter((service) => service !== undefined);
  if (requireActive && selected.some((service) => !service.isActive)) {
    return { ok: false, error: "service_inactive" };
  }

  const nights = nightsBetween(stay.checkIn, stay.checkOut);
  if (stay.checkIn >= stay.checkOut || nights > MAX_STAY_NIGHTS) return { ok: false, error: "invalid_dates" };
  if (options.notBefore && stay.checkIn < options.notBefore) return { ok: false, error: "past_date" };
  if (stay.guests > room.capacity) return { ok: false, error: "too_many_guests" };

  const ranges = getBookedRanges(room.id, { excludeId: options.excludeBookingId, now: options.now });
  if (freeUnitsForStay(ranges, room.unitsCount, stay.checkIn, stay.checkOut) === 0) {
    return { ok: false, error: "unavailable" };
  }

  const totalPrice = calculateTotal({
    pricePerNight: room.pricePerNight,
    nights,
    guests: stay.guests,
    services: selected,
  });

  return { ok: true, room, totalPrice };
}
