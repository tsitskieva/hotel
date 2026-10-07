import { siteConfig } from "@/config/site.config";
import { guestsGenitiveLabel } from "@/components/booking/formatting";
import { calculateRoomTotal } from "@/lib/pricing";
import type { AvailabilityState } from "@/components/booking/useRoomAvailability";
import type { ResolvedRoom } from "@/types";

/**
 * Почему категорию сейчас нельзя выбрать — одно правило для главной, каталога, выдвижной
 * панели и страницы номера. Сайт называет гостю настоящую причину, поэтому причины
 * различаются, а не сливаются в одно «недоступно».
 *
 *  withdrawn — сняли с продажи уже после загрузки страницы (сервер так ответил)
 *  capacity  — не вмещает выбранное число гостей
 *  busy      — на эти даты заняты все номера категории
 *
 * Вместимость проверяется раньше занятости: номеру, куда гости не помещаются, другие даты
 * не помогут, и гостю нужна причина, которую он может устранить.
 *
 * `guests: null` — гость состав не указывал: вместимость не проверяется вовсе (причины `capacity`
 * не бывает), наличие по датам работает как обычно. Число подставлять вместо `null` нельзя.
 *
 * Это подсказка гостю, а не защита: окончательно решает сервер (quoteStay).
 */
export type RoomBlockReason = "withdrawn" | "capacity" | "busy";

export function roomBlockReason(
  room: Pick<ResolvedRoom, "id" | "capacity">,
  { availability, guests }: { availability: AvailabilityState; guests: number | null }
): RoomBlockReason | null {
  if (availability.withdrawnRoomIds.includes(room.id)) return "withdrawn";
  if (guests !== null && guests > room.capacity) return "capacity";
  if (availability.status === "ready" && availability.unavailableRoomIds.includes(room.id)) return "busy";
  return null;
}

/** Категории, которые ещё продаются: снятые после загрузки страницы не в счёт */
export function roomsOnSale<T extends Pick<ResolvedRoom, "id">>(rooms: T[], availability: AvailabilityState): T[] {
  return rooms.filter((room) => !availability.withdrawnRoomIds.includes(room.id));
}

/**
 * Сколько гостей помещается в один номер — по категориям в продаже, а не по всему конфигу:
 * иначе снятый с продажи люкс обещал бы гостю место, которого нет.
 */
export function maxRoomCapacity(rooms: Pick<ResolvedRoom, "capacity">[]): number {
  return rooms.reduce((max, room) => Math.max(max, room.capacity), 0);
}

/**
 * Итог поиска целиком — для заголовка над списком и общего сообщения.
 *
 *  group         — гостей больше, чем помещается в любой номер (от дат не зависит); без состава не бывает
 *  idle          — дат нет
 *  checking      — проверка занятости идёт
 *  error         — проверить не удалось
 *  available     — есть свободная категория, вмещающая всех
 *  allBusy       — заняты все категории
 *  noneForGuests — подходящие по вместимости заняты, свободные малы; без состава не бывает
 */
export type SearchOutcome = "group" | "idle" | "checking" | "error" | "available" | "allBusy" | "noneForGuests";

export function searchOutcome(
  rooms: ResolvedRoom[],
  { availability, guests, hasDates }: { availability: AvailabilityState; guests: number | null; hasDates: boolean }
): SearchOutcome {
  const onSale = roomsOnSale(rooms, availability);
  if (guests !== null && onSale.length > 0 && guests > maxRoomCapacity(onSale)) return "group";
  if (!hasDates) return "idle";
  if (availability.status === "loading" || availability.status === "idle") return "checking";
  if (availability.status === "error") return "error";

  const busy = (room: ResolvedRoom) => availability.unavailableRoomIds.includes(room.id);
  const fitsGuests = (room: ResolvedRoom) => guests === null || room.capacity >= guests;
  if (onSale.some((room) => fitsGuests(room) && !busy(room))) return "available";
  if (onSale.every(busy)) return "allBusy";
  // Свободная категория есть, но не вмещает гостей — состав при этом точно известен
  return "noneForGuests";
}

/**
 * Заголовок над списком по настоящей причине. null — у вызывающей стороны свой текст
 * (дат нет, идёт проверка, проверить не удалось).
 */
export function outcomeHeading(outcome: SearchOutcome, guests: number | null): string | null {
  const texts = siteConfig.booking.unavailable;
  switch (outcome) {
    case "group":
      return guests === null ? null : texts.group.heading({ guestsLabel: guestsGenitiveLabel(guests) });
    case "allBusy":
      return texts.list.allBusyHeading;
    case "noneForGuests":
      return guests === null ? null : texts.list.noneForGuestsHeading({ guestsLabel: guestsGenitiveLabel(guests) });
    case "available":
      return texts.list.available;
    default:
      return null;
  }
}

export interface FreeAlternative<T extends ResolvedRoom = ResolvedRoom> {
  /** Тот же объект, что пришёл на вход: у номера из каталога сайта есть slug для ссылки */
  room: T;
  /** Предварительная стоимость проживания без услуг — та же функция, что везде */
  stayTotal: number;
}

/**
 * Свободные на эти даты категории, вмещающие гостей, — замена номеру, который взять нельзя.
 * Отбираются ближайшие по цене за ночь к текущему номеру (гость уже выбрал уровень цены),
 * при равенстве — по порядку из данных; показываются по возрастанию цены.
 */
export function freeAlternatives<T extends ResolvedRoom>(
  rooms: T[],
  current: Pick<ResolvedRoom, "id" | "pricePerNight">,
  { availability, guests, nights, limit }: { availability: AvailabilityState; guests: number | null; nights: number; limit: number }
): { shown: FreeAlternative<T>[]; total: number } {
  if (availability.status !== "ready" || nights <= 0) return { shown: [], total: 0 };

  const free = roomsOnSale(rooms, availability).filter(
    (room) =>
      room.id !== current.id &&
      (guests === null || room.capacity >= guests) &&
      !availability.unavailableRoomIds.includes(room.id)
  );

  const nearest = free
    .map((room, order) => ({ room, order, distance: Math.abs(room.pricePerNight - current.pricePerNight) }))
    .sort((a, b) => a.distance - b.distance || a.order - b.order)
    .slice(0, limit)
    .map(({ room }) => room)
    .sort((a, b) => a.pricePerNight - b.pricePerNight);

  return {
    shown: nearest.map((room) => ({
      room,
      stayTotal: calculateRoomTotal({ pricePerNight: room.pricePerNight, nights }),
    })),
    total: free.length,
  };
}

/** Самая большая вместимость среди свободных, но малых категорий — для «остальные вмещают до N» */
export function freeSmallCapacity(rooms: ResolvedRoom[], availability: AvailabilityState, guests: number | null): number {
  if (guests === null) return 0;
  const small = roomsOnSale(rooms, availability).filter(
    (room) => room.capacity < guests && !availability.unavailableRoomIds.includes(room.id)
  );
  return maxRoomCapacity(small);
}
