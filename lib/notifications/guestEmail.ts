import { siteConfig } from "@/config/site.config";
import {
  formatDateRange,
  formatPrice,
  guestsWord,
  nightsWord,
} from "@/components/booking/formatting";
import { getRequestRows } from "@/lib/db/bookings";
import { getServiceById } from "@/lib/db/services";
import { guestRequestUrl } from "@/lib/guestLink";
import { getHotelContacts } from "@/lib/hotelContacts";
import { guestStatusView } from "@/lib/guestStatus";
import { nightsBetween } from "@/lib/pricing";
import { INCLUDES_REQUEST_LEVEL, REQUEST_LEVEL_TITLE, requestServiceLabel, requestServicesView } from "@/lib/requestServices";
import { getRoomById } from "@/lib/rooms";
import type { BookingRecord, BookingStatus, GuestEmailKind } from "@/types";

/**
 * Письма гостю — раздел 9 файла состояния. Их два: заявка принята и статус изменился.
 *
 * Тексты статусов берутся из guestStatusView() — ровно те же, что на странице заявки.
 * Своих формулировок здесь нет намеренно: письмо и страница рассказывают гостю об одной
 * и той же заявке, и разойтись они не должны. Новое здесь только тема письма.
 *
 * Писем на заселение, выезд, неявку и истечение срока удержания нет. Кнопки «Подобрать другие
 * даты» у отказа в письме тоже нет: в письме ссылка на страницу заявки, кнопка — там.
 */

export interface GuestEmailContent {
  subject: string;
  text: string;
  html: string;
}

/** Какое письмо полагается записи в этом статусе; null — письма нет */
export function guestEmailKindFor(status: BookingStatus): GuestEmailKind | null {
  switch (status) {
    case "pending":
      return "received";
    case "confirmed":
      return "confirmed";
    // Отказ отеля пишется в историю тем же видом, что закрытие: вид — это «какое письмо
    // ушло», а чем кончилась заявка, видно по статусу. Новый вид потребовал бы пересборки
    // guest_emails (там CHECK) и ломал бы откат на версию до задачи 10.
    case "cancelled":
    case "declined":
      return "closed";
    default:
      return null;
  }
}

function subjectFor(kind: GuestEmailKind, booking: BookingRecord): string {
  const { subjects } = siteConfig.booking.guestEmail;
  const hotelName = siteConfig.business.name;
  // Номер заявки, а не строки (задача 11): для заявки из одного номера — то же число
  const id = booking.requestId;

  switch (kind) {
    case "received":
      return subjects.received({ id, hotelName });
    case "confirmed":
      return subjects.confirmed({ hotelName });
    case "closed":
      return booking.status === "declined" ? subjects.declined({ id, hotelName }) : subjects.closed({ id, hotelName });
  }
}

function serviceNamesOf(room: Pick<BookingRecord, "upsellIds">): string[] {
  return room.upsellIds.map((id) => getServiceById(id)?.name ?? "Дополнительная услуга");
}

/**
 * Состав заявки теми же подписями, что на странице заявки. У заявки из нескольких номеров
 * (задача 11, этап 2) — строка на каждый номер плюс общий итог; у одного номера вывод не
 * меняется.
 */
function summaryRows(booking: BookingRecord, rooms: BookingRecord[]): [string, string][] {
  const nights = nightsBetween(booking.checkIn, booking.checkOut);

  if (rooms.length > 1) {
    const rows: [string, string][] = [
      ["Номер заявки", `№${booking.requestId}`],
      ["Даты", `${formatDateRange(booking.checkIn, booking.checkOut)} · ${nights} ${nightsWord(nights)}`],
    ];
    const view = requestServicesView(rooms, nights, { service: getServiceById, roomPrice: (id) => getRoomById(id)?.pricePerNight });
    rooms.forEach((room, index) => {
      // Категорию и услуги берём даже снятые с продажи: гость заказывал именно их
      const roomInfo = getRoomById(room.roomId);
      const shown = view.rooms[index];
      const services = serviceNamesOf({ upsellIds: shown.serviceIds });
      const guestsPart = `${room.guests} ${guestsWord(room.guests)}`;
      const servicesPart = services.length > 0 ? ` · ${services.join(", ")}` : "";
      const pricePart = `${formatPrice(shown.amount)}${shown.includesRequestLevel ? ` (${INCLUDES_REQUEST_LEVEL})` : ""}`;
      rows.push([`Номер ${index + 1} · ${roomInfo?.name ?? room.roomId}`, `${guestsPart}${servicesPart} · ${pricePart}`]);
    });
    if (view.requestLevel.length > 0) {
      rows.push([
        REQUEST_LEVEL_TITLE,
        view.requestLevel.map(({ id, amount }) => requestServiceLabel(getServiceById(id)?.name ?? "Дополнительная услуга", amount, formatPrice)).join(", "),
      ]);
    }
    const totalPriceSum = rooms.reduce((sum, room) => sum + room.totalPrice, 0);
    rows.push(["Предварительная стоимость", formatPrice(totalPriceSum)]);
    return rows;
  }

  // Категорию и услуги берём даже снятые с продажи: гость заказывал именно их
  const room = getRoomById(booking.roomId);
  const services = serviceNamesOf(booking);

  const rows: [string, string][] = [
    ["Номер заявки", `№${booking.requestId}`],
    ["Категория", room?.name ?? booking.roomId],
    ["Даты", `${formatDateRange(booking.checkIn, booking.checkOut)} · ${nights} ${nightsWord(nights)}`],
    ["Гости", `${booking.guests} ${guestsWord(booking.guests)}`],
  ];
  if (services.length > 0) rows.push(["Услуги", services.join(", ")]);
  rows.push(["Предварительная стоимость", formatPrice(booking.totalPrice)]);

  return rows;
}

/** В HTML попадают имя гостя, названия номеров и услуг — всё это может содержать `<` и `&` */
function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * Письмо без картинок, таблиц-раскладок и рекламы: одна колонка, крупный текст, ссылка
 * отдельной строкой. Так оно читается с телефона и не выглядит рассылкой для спам-фильтра.
 * Стили только инлайновые — почтовые клиенты вырезают <style> без предупреждения.
 */
function renderHtml(parts: {
  heading: string;
  body: string;
  submitted: string | null;
  rows: [string, string][];
  url: string;
  guestName: string;
  hotelPhone: string;
  hotelEmail: string;
}): string {
  const rows = parts.rows
    .map(
      ([label, value]) =>
        `<tr>` +
        `<td style="padding:6px 16px 6px 0;color:#6b6259;font-size:15px;vertical-align:top">${escapeHtml(label)}</td>` +
        `<td style="padding:6px 0;font-size:15px;font-weight:600;vertical-align:top">${escapeHtml(value)}</td>` +
        `</tr>`
    )
    .join("");

  return `<!doctype html>
<html lang="ru">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:24px 16px;background:#F6F1EA;color:#2B2621;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif;line-height:1.5">
  <div style="max-width:600px;margin:0 auto">
    <p style="margin:0 0 20px;font-size:14px;color:#6b6259">${escapeHtml(siteConfig.business.name)}</p>

    <div style="background:#FFFFFF;border-radius:16px;padding:24px">
      <h1 style="margin:0 0 12px;font-size:22px;line-height:1.3">${escapeHtml(parts.heading)}</h1>
      <p style="margin:0 0 8px;font-size:16px">${escapeHtml(parts.guestName)}, здравствуйте.</p>
      <p style="margin:0;font-size:16px">${escapeHtml(parts.body)}</p>
      ${parts.submitted ? `<p style="margin:16px 0 0;font-size:14px;color:#6b6259">${escapeHtml(parts.submitted)}</p>` : ""}

      <table role="presentation" cellpadding="0" cellspacing="0" style="width:100%;margin:20px 0 0;border-top:1px solid #E6DED4;border-collapse:collapse">
        ${rows}
      </table>

      <p style="margin:24px 0 0;font-size:16px">
        <a href="${escapeHtml(parts.url)}" style="color:#C1622D;font-weight:600;word-break:break-all">Открыть страницу заявки</a>
      </p>
      <p style="margin:8px 0 0;font-size:13px;color:#6b6259;word-break:break-all">${escapeHtml(parts.url)}</p>
    </div>

    <p style="margin:20px 0 0;font-size:13px;color:#6b6259">
      ${escapeHtml(parts.hotelPhone)} · ${escapeHtml(parts.hotelEmail)}<br>
      Ответьте на это письмо, если у вас есть вопросы по поездке.
    </p>
  </div>
</body>
</html>`;
}

function renderText(parts: {
  heading: string;
  body: string;
  submitted: string | null;
  rows: [string, string][];
  url: string;
  guestName: string;
  hotelPhone: string;
  hotelEmail: string;
}): string {
  return [
    parts.heading,
    "",
    `${parts.guestName}, здравствуйте.`,
    "",
    parts.body,
    ...(parts.submitted ? ["", parts.submitted] : []),
    "",
    ...parts.rows.map(([label, value]) => `${label}: ${value}`),
    "",
    "Страница заявки:",
    parts.url,
    "",
    `${siteConfig.business.name}`,
    `${parts.hotelPhone} · ${parts.hotelEmail}`,
    "Ответьте на это письмо, если у вас есть вопросы по поездке.",
  ].join("\n");
}

export function buildGuestEmail(
  booking: BookingRecord,
  kind: GuestEmailKind,
  siteUrl: string
): GuestEmailContent {
  // Все номера заявки (задача 11, этап 2) — у одного номера rooms.length === 1, и письмо
  // выглядит ровно как раньше.
  const rooms = getRequestRows(booking.requestId);
  const view = guestStatusView(booking, new Date(), rooms.length);
  const contacts = getHotelContacts();
  const parts = {
    heading: view.heading,
    body: view.body,
    // «Заявка отправлена 21 сентября в 13:40» — есть только у неразобранной заявки
    submitted: view.submitted,
    rows: summaryRows(booking, rooms),
    url: guestRequestUrl(booking.guestToken, siteUrl),
    guestName: booking.guestName,
    // Подпись письма — контакты отеля из базы
    hotelPhone: contacts.phone,
    hotelEmail: contacts.email,
  };

  return {
    subject: subjectFor(kind, booking),
    text: renderText(parts),
    html: renderHtml(parts),
  };
}
