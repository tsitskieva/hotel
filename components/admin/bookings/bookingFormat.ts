import { siteConfig } from "@/config/site.config";
import { formatDateRange, guestsWord, nightsWord } from "@/components/booking/formatting";
import { nightsBetween, type PricingLine } from "@/lib/pricing";
import type { BookingRecord, ContactType } from "@/types";

/** Подписи и ссылки для броней в админке. Цены и даты — из components/booking/formatting.ts. */

export const CONTACT_TYPE_LABELS: Record<ContactType, string> = {
  phone: "Телефон",
  telegram: "Telegram",
};

export const SOURCE_LABELS: Record<BookingRecord["source"], string> = {
  guest: "С сайта",
  admin: "Создана администратором",
};

/** Ссылка, по которой администратор сразу звонит или пишет гостю */
export function contactHref(contactType: ContactType, contact: string): string | null {
  if (contactType === "phone") {
    const digits = contact.replace(/[^\d+]/g, "");
    return digits.length >= 5 ? `tel:${digits}` : null;
  }
  const username = contact.trim().replace(/^@/, "");
  return /^[A-Za-z0-9_]{4,}$/.test(username) ? `https://t.me/${username}` : null;
}

export function roomName(roomId: string): string {
  return siteConfig.rooms.find((r) => r.id === roomId)?.name ?? roomId;
}

/** Названия услуг; услуга, которой больше нет в конфиге, помечается, а не пропадает молча */
export function serviceNames(upsellIds: string[]): string[] {
  return upsellIds.map(
    (id) => siteConfig.services.find((s) => s.id === id)?.name ?? `${id} (больше не предлагается)`
  );
}

/** Подпись строки разбивки стоимости — как в итоге формы бронирования на сайте */
export function pricingLineLabel(line: PricingLine, booking: Pick<BookingRecord, "roomId" | "guests">, nights: number): string {
  if (line.kind === "room") return `${roomName(booking.roomId)} × ${nights} ${nightsWord(nights)}`;

  const service = siteConfig.services.find((s) => s.id === line.serviceId);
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

/** «15–19 сентября · 4 ночи»; год — только если заезд не в текущем году */
export function stayLabel(checkIn: string, checkOut: string): string {
  const nights = nightsBetween(checkIn, checkOut);
  const year = checkIn.slice(0, 4);
  const yearSuffix = year !== String(new Date().getFullYear()) ? ` ${year}` : "";
  return `${formatDateRange(checkIn, checkOut)}${yearSuffix} · ${nights} ${nightsWord(nights)}`;
}

/** Метка времени из БД (UTC "ГГГГ-ММ-ДД ЧЧ:ММ:СС") в местное «15.09.2026, 13:40» */
export function formatTimestamp(value: string): string {
  const date = new Date(`${value.replace(" ", "T")}Z`);
  return date.toLocaleString("ru-RU", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

/** Только дата из метки времени БД: «15.09.2026» */
export function formatTimestampDate(value: string): string {
  return new Date(`${value.replace(" ", "T")}Z`).toLocaleDateString("ru-RU");
}

/** Коды ошибок API броней → текст для администратора */
const API_ERROR_MESSAGES: Record<string, string> = {
  unavailable: "На эти даты нет свободных номеров выбранного типа.",
  too_many_guests: "Столько гостей не поместится в выбранный номер.",
  invalid_dates: "Проверьте даты: выезд должен быть позже заезда, срок — не больше 180 ночей.",
  past_date: "Дата заезда уже прошла.",
  unknown_room: "Такого типа номера нет.",
  unknown_service: "Одна из услуг больше не предлагается.",
  check_in_not_today: "Сразу заселить можно только с заездом сегодня.",
  check_in_locked: "Гость уже заехал — дату заезда изменить нельзя.",
  not_editable: "Завершённую или отменённую бронь изменить нельзя.",
  not_allowed: "Это действие недоступно для текущего статуса брони.",
  before_check_in: "Это можно отметить только начиная с даты заезда.",
  status_changed: "Статус брони только что изменился. Обновите страницу.",
  invalid_input: "Проверьте заполнение полей.",
  not_found: "Бронь не найдена.",
};

export function apiErrorMessage(code: unknown): string {
  return (typeof code === "string" && API_ERROR_MESSAGES[code]) || "Не удалось сохранить. Попробуйте ещё раз.";
}
