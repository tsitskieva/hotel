import { MAX_STAY_NIGHTS, freeUnitsForStay } from "@/lib/availability";
import { getBookedRanges } from "@/lib/db/bookings";
import { getServiceById } from "@/lib/db/services";
import { calculateTotal, nightsBetween } from "@/lib/pricing";
import { getActiveRooms, getRoomById } from "@/lib/rooms";
import type { DateRange, RequestRoom, ResolvedRoom, ServiceRecord } from "@/types";

export type StayError =
  | "unknown_room"
  | "unknown_service"
  | "invalid_dates"
  | "past_date"
  | "beyond_horizon"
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
 * Даты проживания: порядок, срок не больше MAX_STAY_NIGHTS, заезд не раньше `notBefore`, выезд
 * не позже `notAfter` (горизонт бронирования — bookingWindow в lib/availability.ts). Одна
 * проверка для заявки и для наличия по категориям (GET /api/availability/stay): ручка не
 * отвечает «свободно» на даты, которые заявка отклонит.
 */
export function stayDatesBlocker(
  stay: Pick<StayRequest, "checkIn" | "checkOut">,
  { notBefore, notAfter }: { notBefore?: string; notAfter?: string } = {}
): Extract<StayError, "invalid_dates" | "past_date" | "beyond_horizon"> | null {
  if (stay.checkIn >= stay.checkOut || nightsBetween(stay.checkIn, stay.checkOut) > MAX_STAY_NIGHTS) {
    return "invalid_dates";
  }
  if (notBefore && stay.checkIn < notBefore) return "past_date";
  if (notAfter && stay.checkOut > notAfter) return "beyond_horizon";
  return null;
}

/**
 * Можно ли принять проживание в эту категорию — всё, кроме услуг: продаётся ли категория,
 * даты, срок, прошлое, вместимость и свободные номера по каждой ночи. Одно правило для заявки
 * (quoteRequest ниже) и для поиска ближайших свободных дат (lib/nearestStays.ts): второго
 * правила занятости нет.
 *
 * Занятость передаётся функцией и читается последней: запрос к базе нужен, только если все
 * остальные проверки прошли, — а поиск ближайших дат передаёт уже прочитанные брони, чтобы не
 * ходить в базу за каждым вариантом.
 *
 * `guests: null` — состав гостей неизвестен (поиск по датам, пока гость его не указал): вместимость
 * не проверяется, остальное — как всегда. Заявка с сайта и из админки всегда передаёт число.
 *
 * `need` — сколько номеров этой категории нужно заявке (задача 11). Отказ по занятости — если
 * в самую загруженную ночь свободно меньше; для одного номера это прежнее «свободно ноль».
 */
export function stayBlocker(
  room: ResolvedRoom,
  stay: Pick<StayRequest, "checkIn" | "checkOut"> & { guests: number | null },
  bookedRanges: () => DateRange[],
  {
    notBefore,
    notAfter,
    requireActive = true,
    need = 1,
  }: { notBefore?: string; notAfter?: string; requireActive?: boolean; need?: number } = {}
): StayError | null {
  if (requireActive && !room.isActive) return "room_inactive";

  const dates = stayDatesBlocker(stay, { notBefore, notAfter });
  if (dates) return dates;
  if (stay.guests !== null && stay.guests > room.capacity) return "too_many_guests";

  if (freeUnitsForStay(bookedRanges(), room.unitsCount, stay.checkIn, stay.checkOut) < need) {
    return "unavailable";
  }
  return null;
}

export interface QuoteOptions {
  notBefore?: string;
  /**
   * Последний допустимый день выезда — горизонт бронирования (bookingWindow), один для гостя и
   * администратора. Правка заявки передаёт его только при изменённом выезде.
   */
  notAfter?: string;
  /**
   * Заявка, строки которой не конкурируют с ней самой: подтверждение, продление и правка
   * существующей заявки (задача 11 — номер заявки, а не строки).
   */
  excludeRequestId?: number;
  /**
   * Номер и услуги должны сейчас предлагаться. Правка заявки (задача 11, этап 3) передаёт у
   * номера `existing` — каким он был: прежнюю категорию и прежние услуги могли снять с продажи
   * уже после того, как гость их выбрал, и это не повод запретить правку дат; добавленный номер,
   * новая категория и добавленная услуга обязаны быть в продаже. false — не проверять вовсе.
   */
  requireActive?: boolean;
  /**
   * Момент, на который проверяется занятость: заявка держит номер только до своего срока
   * (lib/roomHold.ts). По умолчанию — сейчас; задаётся ради воспроизводимости снимка.
   */
  now?: Date;
}

/** Проверенный номер заявки: категория и сумма номера с его услугами */
export interface QuotedRoom {
  room: ResolvedRoom;
  totalPrice: number;
}

/** Нехватка номеров категории на весь срок: сколько нужно заявке и сколько свободно */
export interface Shortage {
  roomId: string;
  need: number;
  free: number;
}

export type RequestQuote =
  | { ok: true; rooms: QuotedRoom[]; totalPrice: number }
  | {
      ok: false;
      error: StayError;
      /** Какой по порядку номер заявки (с нуля) не прошёл; у занятости — первый номер категории */
      roomIndex: number;
      roomId: string;
      /** Только у занятости: сколько номеров категории нужно и сколько свободно на весь срок */
      need?: number;
      free?: number;
      /** Только у занятости: все категории, которых не хватило, по порядку появления в заявке */
      shortages?: Shortage[];
      /** Только у отказа по услуге: какая услуга не прошла */
      serviceId?: string;
    };

/** Номер заявки для проверки; `existing` — каким он был до правки (см. QuoteOptions.requireActive) */
export type QuoteRoom = Pick<RequestRoom, "roomId" | "guests" | "upsellIds"> & {
  existing?: { roomId: string; upsellIds: string[] };
  /**
   * Услуги, которые уже были в первой строке заявки. Услуга всей заявки лежит в первом номере и при его удалении
   * переходит на новый первый: для снятой с предложения это не добавление (lib/requestServices.ts)
   */
  keptServiceIds?: string[];
};

/**
 * Сколько номеров категории свободно на весь срок — в самую загруженную ночь, по правилу
 * удержания (getBookedRanges). Одна функция для проверки заявки (requestShortages) и наличия по
 * категориям (categoryAvailability): число, которое видит гость, и граница, по которой заявку
 * принимают, не могут разойтись.
 */
export function freeUnitsOf(
  room: Pick<ResolvedRoom, "id" | "unitsCount">,
  checkIn: string,
  checkOut: string,
  { excludeRequestId, now }: Pick<QuoteOptions, "excludeRequestId" | "now"> = {}
): number {
  return freeUnitsForStay(getBookedRanges(room.id, { excludeRequestId, now }), room.unitsCount, checkIn, checkOut);
}

/** Наличие категории на даты: всего номеров и сколько свободно на весь срок */
export interface CategoryAvailability {
  roomId: string;
  units: number;
  free: number;
}

/**
 * Наличие каждой категории в продаже на даты (задача 11, страница заявки). Предварительное, как
 * любое наличие до отправки: окончательно решает quoteRequest при записи. Даты вызывающий
 * проверяет заранее (stayDatesBlocker).
 */
export function categoryAvailability(
  checkIn: string,
  checkOut: string,
  { now }: Pick<QuoteOptions, "now"> = {}
): CategoryAvailability[] {
  return getActiveRooms().map((room) => ({
    roomId: room.id,
    units: room.unitsCount,
    free: freeUnitsOf(room, checkIn, checkOut, { now }),
  }));
}

/**
 * Занятость заявки: каждая категория один раз на суммарное число её номеров, без своей заявки
 * (`excludeRequestId`). Пусто — номеров хватает. Категория, которой нет в данных отеля,
 * пропускается: номеров, которые можно было бы занять дважды, у неё нет.
 *
 * Отдельно от прочих проверок (задача 11, этап 3): подтверждение и продление смотрят только
 * занятость, и отказ номера по другой причине — гостей больше вместимости, которую уменьшили
 * после приёма, удалённая услуга — не должен её пропускать.
 */
export function requestShortages(
  request: { checkIn: string; checkOut: string; rooms: Pick<RequestRoom, "roomId">[] },
  { excludeRequestId, now }: Pick<QuoteOptions, "excludeRequestId" | "now"> = {}
): Shortage[] {
  const need = new Map<string, number>();
  for (const { roomId } of request.rooms) need.set(roomId, (need.get(roomId) ?? 0) + 1);

  const shortages: Shortage[] = [];
  for (const [roomId, count] of need) {
    const room = getRoomById(roomId);
    if (!room) continue;
    const free = freeUnitsOf(room, request.checkIn, request.checkOut, { excludeRequestId, now });
    if (free < count) shortages.push({ roomId, need: count, free });
  }
  return shortages;
}

/**
 * Серверная проверка и расчёт заявки — одна для формы на сайте, ручного создания, подтверждения,
 * продления и правки в админке, поэтому правила у них не расходятся. Цена считается здесь
 * заново, клиенту не доверяем.
 *
 * Заявка — «всё или ничего» (задача 11): не прошёл один номер — отказ всей заявке. Сначала
 * каждый номер по порядку проходит те же проверки и в том же порядке, что раньше проходила
 * бронь на один номер (категория, снята с продажи, услуги, даты, прошлое, вместимость); затем
 * занятость — каждая категория один раз на суммарное число её номеров в заявке. Сумма каждого
 * номера — прежней calculateTotal, сумма заявки — их сумма: второго расчёта нет.
 *
 * Проверку и запись вызывающий делает одним синхронным куском в транзакции
 * (lib/requestWrites.ts): между ними не должно быть await.
 */
export function quoteRequest(
  request: { checkIn: string; checkOut: string; rooms: QuoteRoom[] },
  options: QuoteOptions = {}
): RequestQuote {
  const requireActive = options.requireActive ?? true;
  const quoted: (QuotedRoom & { services: ServiceRecord[] })[] = [];

  for (const [roomIndex, item] of request.rooms.entries()) {
    const fail = (error: StayError): Extract<RequestQuote, { ok: false }> => ({ ok: false, error, roomIndex, roomId: item.roomId });
    // Номер, оставшийся в своей категории при правке, может быть в снятой — остальные нет
    const roomMustBeActive = requireActive && item.existing?.roomId !== item.roomId;

    // Цены берём из базы (lib/rooms.ts, lib/db/services.ts): администратор меняет их в админке,
    // и расчёт обязан совпадать с тем, что видит гость на сайте.
    const room = getRoomById(item.roomId);
    if (!room) return fail("unknown_room");
    // Снятая категория называется раньше ошибок услуг — порядок отказов тот же, что был
    if (roomMustBeActive && !room.isActive) return fail("room_inactive");

    const services = [...new Set(item.upsellIds)].map((id) => getServiceById(id));
    const unknownIndex = services.findIndex((service) => !service);
    if (unknownIndex !== -1) return { ...fail("unknown_service"), serviceId: [...new Set(item.upsellIds)][unknownIndex] };
    const selected = services.filter((service) => service !== undefined);
    const addedInactive = selected.find(
      (service) => !service.isActive && !item.existing?.upsellIds.includes(service.id) && !item.keptServiceIds?.includes(service.id)
    );
    if (requireActive && addedInactive) return { ...fail("service_inactive"), serviceId: addedInactive.id };

    // Всё, кроме занятости: её категория проверяет ниже один раз на все свои номера
    const blocker = stayBlocker(
      room,
      { checkIn: request.checkIn, checkOut: request.checkOut, guests: item.guests },
      () => [],
      { notBefore: options.notBefore, notAfter: options.notAfter, requireActive: roomMustBeActive }
    );
    if (blocker) return fail(blocker);

    quoted.push({ room, services: selected, totalPrice: 0 });
  }

  // Занятость — по категориям в порядке первого появления в заявке. Отказ называет первую
  // нехватку (номер и категорию) и все нехватки списком
  const shortages = requestShortages(request, options);
  if (shortages.length > 0) {
    const [first] = shortages;
    const roomIndex = request.rooms.findIndex((room) => room.roomId === first.roomId);
    return { ok: false, error: "unavailable", roomIndex, roomId: first.roomId, need: first.need, free: first.free, shortages };
  }

  const nights = nightsBetween(request.checkIn, request.checkOut);
  const rooms = quoted.map(({ room, services }, index) => ({
    room,
    totalPrice: calculateTotal({
      pricePerNight: room.pricePerNight,
      nights,
      guests: request.rooms[index].guests,
      services,
    }),
  }));
  return { ok: true, rooms, totalPrice: rooms.reduce((sum, r) => sum + r.totalPrice, 0) };
}

/**
 * Проверка и расчёт проживания в одном номере — quoteRequest на заявку из одного номера.
 * Отдельного правила здесь нет; нужна там, где речь всегда об одном номере (сетка проверок,
 * снимок занятости).
 */
export function quoteStay(stay: StayRequest, options: QuoteOptions = {}): StayQuote {
  const quote = quoteRequest(
    {
      checkIn: stay.checkIn,
      checkOut: stay.checkOut,
      rooms: [{ roomId: stay.roomId, guests: stay.guests, upsellIds: stay.upsellIds }],
    },
    options
  );
  return quote.ok
    ? { ok: true, room: quote.rooms[0].room, totalPrice: quote.totalPrice }
    : { ok: false, error: quote.error };
}
