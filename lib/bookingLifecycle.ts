import type { BookingStatus } from "@/types";

/**
 * Единственный источник правил жизненного цикла брони: подписи, названия записи и какие
 * переходы разрешены. Им пользуются и кнопки карточки брони, и сервер — поэтому интерфейс
 * не может предложить действие, которое сервер отклонит.
 * Модуль без зависимостей от БД: импортируется и на клиенте.
 *
 * Занятость номера живёт отдельно, в lib/roomHold.ts: она скоро перестанет определяться
 * одним лишь статусом, и фрагментам SQL в этом модуле не место.
 */

export const BOOKING_STATUSES = [
  "pending",
  "confirmed",
  "checked_in",
  "checked_out",
  "cancelled",
  "no_show",
] as const satisfies readonly BookingStatus[];

export const STATUS_LABELS: Record<BookingStatus, string> = {
  pending: "Новая заявка",
  confirmed: "Подтверждена",
  checked_in: "Гость заехал",
  checked_out: "Гость выехал",
  cancelled: "Отменена",
  no_show: "Гость не явился",
};

/**
 * Бронь в работе у администратора: её ещё предстоит разобрать, и она показывается фильтром
 * «В работе» в списке броней.
 *
 * Состав совпадает с занимающими номер (lib/roomHold.ts) и с редактируемыми — но это три
 * разных правила, и переиспользовать одно вместо другого нельзя. Ближайший пример: заявка,
 * отпустившая номер по истечении срока удержания, из работы не уходит — её нужно увидеть
 * и закрыть, иначе она потеряется.
 */
export const IN_PROGRESS_STATUSES: readonly BookingStatus[] = ["pending", "confirmed", "checked_in"];

/** Брони, которые приносят доход: подтверждённые, текущие и завершённые проживания */
export const REVENUE_STATUSES: readonly BookingStatus[] = ["confirmed", "checked_in", "checked_out"];

/** Гость действительно жил в отеле (или живёт сейчас) */
export const STAY_STATUSES: readonly BookingStatus[] = ["checked_in", "checked_out"];

/** Данные брони ещё можно редактировать. Остальные статусы — история. */
export const EDITABLE_STATUSES: readonly BookingStatus[] = ["pending", "confirmed", "checked_in"];

/** Статусы, в которые бронь переходит при создании администратором */
export const ADMIN_CREATE_STATUSES = ["confirmed", "pending", "checked_in"] as const satisfies readonly BookingStatus[];

const TRANSITIONS: Record<BookingStatus, readonly BookingStatus[]> = {
  pending: ["confirmed", "cancelled"],
  confirmed: ["checked_in", "no_show", "cancelled"],
  checked_in: ["checked_out"],
  checked_out: [],
  cancelled: [],
  no_show: [],
};

/** Подпись кнопки действия, которое переводит бронь в этот статус (в «Новую заявку» перехода нет) */
export const TRANSITION_LABELS: Record<Exclude<BookingStatus, "pending">, string> = {
  confirmed: "Подтвердить",
  checked_in: "Отметить заезд",
  checked_out: "Отметить выезд",
  cancelled: "Отменить бронь",
  no_show: "Гость не явился",
};

/**
 * Как называется запись в этом статусе. До ответа администратора гость оставил заявку,
 * бронирование появляется только после подтверждения — админка называет это теми же
 * словами, что и сайт.
 */
const RECORD_NOUNS = {
  request: { nom: "Заявка", gen: "заявки", acc: "заявку", ins: "заявкой" },
  booking: { nom: "Бронь", gen: "брони", acc: "бронь", ins: "бронью" },
} as const;

export function recordNoun(
  status: BookingStatus,
  form: keyof (typeof RECORD_NOUNS)["request"] = "nom"
): string {
  return RECORD_NOUNS[status === "pending" ? "request" : "booking"][form];
}

/**
 * Подпись перехода с учётом того, откуда он делается: не подтверждённую заявку
 * отклоняют, подтверждённую бронь отменяют. Статус в обоих случаях один — «Отменена».
 */
export function transitionLabel(from: BookingStatus, to: Exclude<BookingStatus, "pending">): string {
  if (to === "cancelled" && from === "pending") return "Отклонить заявку";
  return TRANSITION_LABELS[to];
}

/** Необратимые действия — интерфейс переспрашивает перед ними */
export const DESTRUCTIVE_TRANSITIONS: readonly BookingStatus[] = ["cancelled", "no_show"];

export function allowedTransitions(from: BookingStatus): readonly BookingStatus[] {
  return TRANSITIONS[from];
}

export type TransitionBlocker = "not_allowed" | "before_check_in";

/**
 * Почему переход сейчас невозможен (null — возможен). Заезд и неявку нельзя отметить раньше
 * даты заезда: гость, приехавший на день раньше, — это уже другие даты брони.
 */
export function transitionBlocker(
  booking: { status: BookingStatus; checkIn: string },
  to: BookingStatus,
  today: string
): TransitionBlocker | null {
  if (!TRANSITIONS[booking.status].includes(to)) return "not_allowed";
  if ((to === "checked_in" || to === "no_show") && today < booking.checkIn) return "before_check_in";
  return null;
}

export function isEditableStatus(status: BookingStatus): boolean {
  return EDITABLE_STATUSES.includes(status);
}
