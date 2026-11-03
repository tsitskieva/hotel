import type { DocumentFieldValues } from "@/lib/documentFields";
import { formatPostalAddress, primaryStateNumber } from "@/lib/legalFormat";
import { responseTimeLabel } from "@/components/booking/formatting";
import type { HotelContacts, LegalDetails } from "@/types";

/**
 * Значения полей-подстановок. Чистая функция: источники передаёт вызывающий (lib/db/siteDocuments.ts). Пустое значение — ""
 * («не заполнено»), подстановок из конфига и догадок нет.
 */

/** Хост из PUBLIC_SITE_URL; переменная пуста или это не адрес — запасное значение из конфига (`business.domain`) */
export function documentDomain(publicSiteUrl: string | undefined, fallback: string): string {
  const configured = publicSiteUrl?.trim();
  if (configured) {
    try {
      const { hostname, protocol } = new URL(configured);
      if (hostname && (protocol === "http:" || protocol === "https:")) return hostname;
    } catch {
      // Неверный адрес — как будто переменной нет: его разбирает lib/siteUrl.ts и пишет в журнал
    }
  }
  return fallback.trim();
}

const RUSSIAN_ZONES: Record<string, string> = {
  "Europe/Kaliningrad": "калининградскому",
  "Europe/Moscow": "московскому",
  "Europe/Samara": "самарскому",
  "Asia/Yekaterinburg": "екатеринбургскому",
  "Asia/Omsk": "омскому",
  "Asia/Krasnoyarsk": "красноярскому",
  "Asia/Irkutsk": "иркутскому",
  "Asia/Yakutsk": "якутскому",
  "Asia/Vladivostok": "владивостокскому",
  "Asia/Magadan": "магаданскому",
  "Asia/Kamchatka": "камчатскому",
};

/** «по московскому времени»; пояс вне России — по смещению: «по времени UTC+4» */
export function timezoneLabel(timezone: string): string {
  const adjective = RUSSIAN_ZONES[timezone];
  if (adjective) return `по ${adjective} времени`;
  try {
    const part = new Intl.DateTimeFormat("en-US", { timeZone: timezone, timeZoneName: "shortOffset" }).formatToParts(new Date(0)).find((item) => item.type === "timeZoneName");
    return `по времени ${(part?.value ?? "GMT").replace("GMT", "UTC")}`;
  } catch {
    return "";
  }
}

/** Родительный падеж после «до»: «до 5 номеров», «до 1 номера», «до 21 номера» */
const roomsGenitive = (count: number): string => `${count} ${count % 10 === 1 && count % 100 !== 11 ? "номера" : "номеров"}`;
/** «до истечения 14 дней», «до истечения 1 дня» */
const daysGenitive = (count: number): string => `${count} ${count % 10 === 1 && count % 100 !== 11 ? "дня" : "дней"}`;

/** «с 09:00 до 21:00»; круглые сутки — словом, как в форме заявки */
export function requestHoursLabel(window: { start: string; end: string }): string {
  const allDay = window.start === "00:00" && (window.end === "24:00" || window.end === "23:59");
  return allDay ? "круглосуточно" : `с ${window.start} до ${window.end}`;
}

/** Значения из настроек бронирования и проживания */
export interface DocumentBookingSources {
  maxRooms: number;
  processingWindow: { start: string; end: string };
  timezone: string;
  responseHours: number;
  checkIn: string;
  checkOut: string;
  linkExtraDays: number;
}

export function documentFieldValues(sources: {
  legal: LegalDetails | null;
  contacts: HotelContacts | null;
  domain: string;
  hotelName: string;
  booking: DocumentBookingSources;
}): Required<DocumentFieldValues> {
  const { legal, contacts, booking } = sources;
  const state = legal ? primaryStateNumber(legal) : null;
  return {
    name: legal?.name.trim() ?? "",
    form: legal?.formShort.trim() ?? "",
    inn: legal?.inn.trim() ?? "",
    // У ИП КПП нет: документ, который его использует, получит «Не заполнено: КПП»
    kpp: legal?.form === "company" ? legal.kpp.trim() : "",
    state_number: state?.value.trim() ? `${state.label} ${state.value.trim()}` : "",
    legal_address: legal?.legalAddress?.trim() ?? "",
    email: contacts?.email.trim() ?? "",
    phone: contacts?.phone.trim() ?? "",
    domain: sources.domain.trim(),
    hotel_name: sources.hotelName.trim(),
    hotel_address: contacts ? formatPostalAddress(contacts.address) : "",
    max_rooms: roomsGenitive(booking.maxRooms),
    request_hours: requestHoursLabel(booking.processingWindow),
    timezone: timezoneLabel(booking.timezone),
    response_time: responseTimeLabel(booking.responseHours).replace(/\s/g, " "),
    check_in: booking.checkIn.trim(),
    check_out: booking.checkOut.trim(),
    guest_link_days: daysGenitive(booking.linkExtraDays),
  };
}
