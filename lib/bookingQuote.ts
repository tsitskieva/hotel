import { MAX_STAY_NIGHTS, freeUnitsForStay } from "@/lib/availability";
import { getBookedRanges } from "@/lib/db/bookings";
import { getServiceById } from "@/lib/db/services";
import { calculateTotal, nightsBetween } from "@/lib/pricing";
import { getRoomById } from "@/lib/rooms";
import type { DateRange, ResolvedRoom } from "@/types";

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

// Предел срока живёт в lib/availability.ts (модуль без базы): его называет и форма гостю.
export { MAX_STAY_NIGHTS };

/**
 * Можно ли принять проживание в эту категорию — всё, кроме услуг: продаётся ли категория,
 * даты, срок, прошлое, вместимость и свободные номера по каждой ночи. Одно правило для заявки
 * (quoteStay ниже) и для поиска ближайших свободных дат (lib/nearestStays.ts): второго
 * правила занятости нет.
 *
 * Занятость передаётся функцией и читается последней: запрос к базе нужен, только если все
 * остальные проверки прошли, — а поиск ближайших дат передаёт уже прочитанные брони, чтобы не
 * ходить в базу за каждым вариантом.
 */
export function stayBlocker(
  room: ResolvedRoom,
  stay: Pick<StayRequest, "checkIn" | "checkOut" | "guests">,
  bookedRanges: () => DateRange[],
  { notBefore, requireActive = true }: { notBefore?: string; requireActive?: boolean } = {}
): StayError | null {
  if (requireActive && !room.isActive) return "room_inactive";

  const nights = nightsBetween(stay.checkIn, stay.checkOut);
  if (stay.checkIn >= stay.checkOut || nights > MAX_STAY_NIGHTS) return "invalid_dates";
  if (notBefore && stay.checkIn < notBefore) return "past_date";
  if (stay.guests > room.capacity) return "too_many_guests";

  if (freeUnitsForStay(bookedRanges(), room.unitsCount, stay.checkIn, stay.checkOut) === 0) {
    return "unavailable";
  }
  return null;
}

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
  // Снятая категория называется раньше ошибок услуг — порядок отказов тот же, что был
  if (requireActive && !room.isActive) return { ok: false, error: "room_inactive" };

  const services = [...new Set(stay.upsellIds)].map((id) => getServiceById(id));
  if (services.some((service) => !service)) return { ok: false, error: "unknown_service" };
  const selected = services.filter((service) => service !== undefined);
  if (requireActive && selected.some((service) => !service.isActive)) {
    return { ok: false, error: "service_inactive" };
  }

  const blocker = stayBlocker(
    room,
    stay,
    () => getBookedRanges(room.id, { excludeId: options.excludeBookingId, now: options.now }),
    { notBefore: options.notBefore, requireActive }
  );
  if (blocker) return { ok: false, error: blocker };

  const totalPrice = calculateTotal({
    pricePerNight: room.pricePerNight,
    nights: nightsBetween(stay.checkIn, stay.checkOut),
    guests: stay.guests,
    services: selected,
  });

  return { ok: true, room, totalPrice };
}
