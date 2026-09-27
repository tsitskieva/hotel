import { formatDateRange, guestsWord, nightsWord } from "@/components/booking/formatting";
import type { Catalog } from "@/components/catalog/CatalogProvider";
import { HOTEL_TIME_ZONE, hotelToday } from "@/lib/dates";
import { recordNoun, transitionLabel } from "@/lib/bookingLifecycle";
import { holdsRoom, requestHoldExpired } from "@/lib/roomHold";
import { nightsBetween, type PricingLine } from "@/lib/pricing";
import type { BookingRecord, BookingStatus, GuestEmailKind, GuestEmailOutcome } from "@/types";

/** Подписи и ссылки для броней в админке. Цены и даты — из components/booking/formatting.ts. */

export const SOURCE_LABELS: Record<BookingRecord["source"], string> = {
  guest: "С сайта",
  admin: "Создана администратором",
};

/**
 * Ссылка, по которой администратор сразу звонит гостю. Телефон хранится в едином виде
 * («+7 900 000 00 01»), но записи, сделанные до этого правила, могли остаться с другим
 * написанием — поэтому не разбор, а отбрасывание всего, кроме цифр и «+».
 */
export function contactHref(contact: string): string | null {
  const digits = contact.replace(/[^\d+]/g, "");
  return digits.length >= 5 ? `tel:${digits}` : null;
}

export function roomName(catalog: Catalog, roomId: string): string {
  return catalog.rooms.find((r) => r.id === roomId)?.name ?? roomId;
}

/** Названия услуг; услуга, которой больше нет в конфиге, помечается, а не пропадает молча */
export function serviceNames(catalog: Catalog, upsellIds: string[]): string[] {
  return upsellIds.map((id) => {
    const service = catalog.services.find((s) => s.id === id);
    if (!service) return `${id} (услуга удалена)`;
    return service.isActive ? service.name : `${service.name} (снята с предложения)`;
  });
}

/** Подпись строки разбивки стоимости — как в итоге формы бронирования на сайте */
export function pricingLineLabel(
  catalog: Catalog,
  line: PricingLine,
  booking: Pick<BookingRecord, "roomId" | "guests">,
  nights: number
): string {
  if (line.kind === "room") return `${roomName(catalog, booking.roomId)} × ${nights} ${nightsWord(nights)}`;

  const service = catalog.services.find((s) => s.id === line.serviceId);
  if (!service) return "Услуга";
  const g = `${booking.guests} ${guestsWord(booking.guests)}`;
  const n = `${nights} ${nightsWord(nights)}`;
  switch (service.unit) {
    case "per_night":
      return `${service.name} × ${n}`;
    case "per_person":
      return `${service.name} × ${g}`;
    case "per_person_per_night":
      return `${service.name} × ${g} × ${n}`;
    default:
      return service.name;
  }
}

/** «15–19 сентября · 4 ночи»; год — только если заезд не в текущем году отеля */
export function stayLabel(checkIn: string, checkOut: string): string {
  const nights = nightsBetween(checkIn, checkOut);
  const year = checkIn.slice(0, 4);
  const yearSuffix = year !== hotelToday().slice(0, 4) ? ` ${year}` : "";
  return `${formatDateRange(checkIn, checkOut)}${yearSuffix} · ${nights} ${nightsWord(nights)}`;
}

/**
 * Момент из БД (UTC «ГГГГ-ММ-ДД ЧЧ:ММ:СС») во время отеля: «15.09.2026, 13:40».
 *
 * Пояс задан явно, а не взят у окружения. Иначе одна и та же запись выглядит по-разному
 * на сервере и в браузере администратора: при рендере на сервере — в поясе VPS, после
 * гидратации — в поясе его ноутбука. Администратор отеля должен видеть время своей стойки.
 */
function timestampToDate(value: string): Date {
  return new Date(`${value.replace(" ", "T")}Z`);
}

export function formatTimestamp(value: string): string {
  return timestampToDate(value).toLocaleString("ru-RU", {
    timeZone: HOTEL_TIME_ZONE,
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

/** Только дата из момента БД, по времени отеля: «15.09.2026» */
export function formatTimestampDate(value: string): string {
  return timestampToDate(value).toLocaleDateString("ru-RU", { timeZone: HOTEL_TIME_ZONE });
}

/**
 * Срок удержания номера по заявке (раздел 9.1) — короткая подпись для списка и полная для
 * карточки. null означает «у записи нет срока»: подтверждённая бронь и заселённый гость
 * держат номер, пока не закроются, и срок им показывать незачем.
 *
 * `now` приходит с сервера, а не берётся из часов браузера: иначе разметка после гидратации
 * разошлась бы с серверной, а администратор в другом поясе видел бы другое состояние.
 */
export function holdLabel(
  booking: Pick<BookingRecord, "status" | "holdUntil">,
  now: Date
): { expired: boolean; moment: string | null; short: string; full: string } | null {
  if (booking.status !== "pending") return null;
  const expired = requestHoldExpired(booking, now);

  if (!booking.holdUntil) {
    // Срока нет вовсе: заявка принята до появления правила и миграцией не заполнена.
    // Номер она не держит, и молчать об этом нельзя.
    return {
      expired: true,
      moment: null,
      short: "срок не задан",
      full: "Срок удержания не задан — номер не держится",
    };
  }

  const moment = formatTimestamp(booking.holdUntil);
  return expired
    ? { expired, moment, short: `срок вышел ${moment}`, full: `Срок вышел ${moment} — номер свободен` }
    : { expired, moment, short: `держит номер до ${moment}`, full: `Держит номер до ${moment}` };
}

/** Коды ошибок API броней → текст для администратора */
const API_ERROR_MESSAGES: Record<string, string> = {
  unavailable: "На эти даты нет свободных номеров выбранного типа.",
  too_many_guests: "Столько гостей не поместится в выбранный номер.",
  invalid_dates: "Проверьте даты: выезд должен быть позже заезда, срок — не больше 180 ночей.",
  past_date: "Дата заезда уже прошла.",
  unknown_room: "Такого типа номера нет.",
  unknown_service: "Одной из услуг больше нет.",
  room_inactive: "Этот тип номера снят с продажи — верните его в разделе «Номера и цены».",
  service_inactive: "Эта услуга снята с предложения — верните её в разделе «Услуги».",
  check_in_not_today: "Сразу заселить можно только с заездом сегодня.",
  check_in_locked: "Гость уже заехал — дату заезда изменить нельзя.",
  not_editable: "Завершённую или отменённую бронь изменить нельзя.",
  not_allowed: "Это действие недоступно для текущего статуса брони.",
  before_check_in: "Это можно отметить только начиная с даты заезда.",
  status_changed: "Статус брони только что изменился. Обновите страницу.",
  room_taken: "Свободных номеров этого типа на эти даты больше нет.",
  // Продление удержания (задача 6)
  hold_in_past: "Этот момент уже прошёл — выберите срок позже текущего времени.",
  hold_not_later: "Новый срок должен быть позже текущего: сократить удержание нельзя.",
  hold_after_check_in: "Удержание можно продлить не дальше конца дня заезда.",
  hold_changed: "Срок удержания только что изменили в другой вкладке. Обновите страницу.",
  invalid_input: "Проверьте заполнение полей.",
  not_found: "Бронь не найдена.",
};

/**
 * Письма гостю (раздел 9) — как они называются в карточке. Вид письма и исход отдельно:
 * администратор должен видеть, какое именно письмо не дошло, а не только что «что-то не ушло».
 */
export const GUEST_EMAIL_KIND_LABELS: Record<GuestEmailKind, string> = {
  received: "Заявка принята",
  confirmed: "Бронирование подтверждено",
  closed: "Заявка закрыта",
};

/**
 * Подпись письма в истории. Отказ отеля пишется видом `closed` (lib/notifications/guestEmail.ts),
 * но у отклонённой заявки администратору понятнее, что ушёл именно отказ.
 */
export function guestEmailKindLabel(kind: GuestEmailKind, status: BookingStatus): string {
  return kind === "closed" && status === "declined" ? "Отказ по заявке" : GUEST_EMAIL_KIND_LABELS[kind];
}

/**
 * Строка истории о закрытии записи (момент — closedAt). Отмена заявки — это отказ самого
 * гостя, отмена брони — отмена; неявка отмечается отдельно.
 */
export function closedHistoryLabel(booking: Pick<BookingRecord, "status" | "closedFrom">): string {
  switch (booking.status) {
    case "declined":
      return "Отклонена";
    case "no_show":
      return "Отмечена неявка";
    default:
      return recordNoun(booking) === "Заявка" ? "Гость отказался" : "Отменена";
  }
}

/**
 * Вопрос перед необратимым действием: что будет и можно ли вернуть.
 *
 * «Номер освободится» — только если запись сейчас правда держит номер: заявка с истёкшим
 * сроком удержания его уже отпустила. Письмо упоминается, если у гостя есть почта, а действие
 * закрывает заявку или бронь (о неявке писем нет); «будет отправлено», а не «уйдёт» — без
 * настроенной почты или на демо-адрес письмо не уходит, это видно потом в истории писем.
 */
export function destructiveQuestion(
  booking: Pick<BookingRecord, "id" | "status" | "closedFrom" | "contactEmail" | "holdUntil">,
  to: Exclude<BookingStatus, "pending">,
  now: Date
): string {
  const question =
    to === "no_show"
      ? "Отметить, что гость не явился?"
      : booking.status === "pending" && to === "cancelled"
        ? `Отметить, что гость отказался от заявки №${booking.id}?`
        : `${transitionLabel(booking.status, to)} №${booking.id}?`;
  const consequence = holdsRoom(booking, now)
    ? `Номер освободится, вернуть ${recordNoun(booking, "acc")} будет нельзя.`
    : `Вернуть ${recordNoun(booking, "acc")} будет нельзя.`;
  const mail = booking.contactEmail && to !== "no_show" ? " Гостю будет отправлено письмо." : "";
  return `${question} ${consequence}${mail}`;
}

export const GUEST_EMAIL_OUTCOME_LABELS: Record<GuestEmailOutcome, string> = {
  sent: "отправлено",
  failed: "не удалось",
  unconfigured: "почта не настроена",
  // Зарезервированный для документации домен (example.com/.org/.net) — письмо намеренно
  // не уходило в сеть, а не потерялось: см. demoStubs.enabled в lib/notifications/email.ts.
  demo: "демо-адрес",
};

export function apiErrorMessage(code: unknown): string {
  return (typeof code === "string" && API_ERROR_MESSAGES[code]) || "Не удалось сохранить. Попробуйте ещё раз.";
}
