import { siteConfig } from "@/config/site.config";
import { recordNoun } from "@/lib/bookingLifecycle";
import { getRequestRows } from "@/lib/db/bookings";
import { getServiceById } from "@/lib/db/services";
import { nightsBetween } from "@/lib/pricing";
import { INCLUDES_REQUEST_LEVEL, REQUEST_LEVEL_TITLE, requestServiceLabel, requestServicesView } from "@/lib/requestServices";
import { fromSqliteTimestamp } from "@/lib/dates";
import { formatHoldDate, formatHoldTime } from "@/lib/roomHold";
import { getRoomById } from "@/lib/rooms";
import type { BookingRecord } from "@/types";

function serviceNamesOf(room: Pick<BookingRecord, "upsellIds">): string[] {
  return namesOf(room.upsellIds);
}

function namesOf(ids: string[]): string[] {
  return ids.map((id) => getServiceById(id)?.name).filter((name): name is string => Boolean(name));
}

const rub = (value: number) => `${value.toLocaleString("ru-RU")} ₽`;

/**
 * Письмо администратору о новой заявке. У заявки из нескольких номеров (задача 11, этап 2) —
 * строка на каждый номер плюс «Гостей всего» и общая сумма; у одного номера письмо не меняется.
 */
export function formatBookingMessage(booking: BookingRecord): string {
  // Все номера заявки — у одного номера rooms.length === 1
  const rooms = getRequestRows(booking.requestId);
  const view = requestServicesView(rooms, nightsBetween(booking.checkIn, booking.checkOut), {
    service: getServiceById,
    roomPrice: (id) => getRoomById(id)?.pricePerNight,
  });

  const header = [
    `Новая ${recordNoun(booking).toLowerCase()} — ${siteConfig.business.name}`,
    `Гость: ${booking.guestName}`,
    `Телефон: ${booking.contact}`,
  ];

  const lines =
    rooms.length > 1
      ? [
          ...header,
          `Даты: ${booking.checkIn} — ${booking.checkOut}`,
          `Номера (${rooms.length}):`,
          ...rooms.map((room, index) => {
            const category = getRoomById(room.roomId);
            const shown = view.rooms[index];
            const services = namesOf(shown.serviceIds);
            const servicesPart = services.length > 0 ? services.join(", ") : "нет";
            return (
              `  ${index + 1}. ${category?.name ?? room.roomId} — ${room.guests} гостей, ` +
              `доп. услуги: ${servicesPart} — ${rub(shown.amount)}${shown.includesRequestLevel ? ` (${INCLUDES_REQUEST_LEVEL})` : ""}`
            );
          }),
          ...(view.requestLevel.length > 0
            ? [`${REQUEST_LEVEL_TITLE}: ${view.requestLevel.map(({ id, amount }) => requestServiceLabel(getServiceById(id)?.name ?? id, amount, rub)).join(", ")}`]
            : []),
          `Гостей всего: ${rooms.reduce((sum, room) => sum + room.guests, 0)}`,
          `Сумма: ${rooms.reduce((sum, room) => sum + room.totalPrice, 0).toLocaleString("ru-RU")} ₽`,
          `Статус: ${booking.status === "confirmed" ? "подтверждено" : "ожидает подтверждения"}`,
        ]
      : [
          ...header,
          `Номер: ${getRoomById(booking.roomId)?.name ?? booking.roomId}`,
          `Даты: ${booking.checkIn} — ${booking.checkOut}`,
          `Гостей: ${booking.guests}`,
          `Доп. услуги: ${serviceNamesOf(booking).length > 0 ? serviceNamesOf(booking).join(", ") : "нет"}`,
          `Сумма: ${booking.totalPrice.toLocaleString("ru-RU")} ₽`,
          `Статус: ${booking.status === "confirmed" ? "подтверждено" : "ожидает подтверждения"}`,
        ];

  // Срок удержания (раздел 9.1): администратор должен видеть, до какого момента заявка
  // держит номер, ещё до того, как откроет админку.
  if (booking.holdUntil) {
    const until = fromSqliteTimestamp(booking.holdUntil);
    lines.push(`Номер придержан до: ${formatHoldTime(until)}, ${formatHoldDate(until)}`);
  }

  return lines.join("\n");
}
