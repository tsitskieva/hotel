import { siteConfig } from "@/config/site.config";
import { recordNoun } from "@/lib/bookingLifecycle";
import { getServiceById } from "@/lib/db/services";
import { getRoomById } from "@/lib/rooms";
import type { BookingRecord } from "@/types";

const contactTypeLabel: Record<BookingRecord["contactType"], string> = {
  phone: "Телефон",
  telegram: "Telegram",
};

export function formatBookingMessage(booking: BookingRecord): string {
  const room = getRoomById(booking.roomId);
  const services = booking.upsellIds.map((id) => getServiceById(id)?.name).filter(Boolean);

  const lines = [
    `Новая ${recordNoun(booking.status).toLowerCase()} — ${siteConfig.business.name}`,
    `Гость: ${booking.guestName}`,
    `${contactTypeLabel[booking.contactType]}: ${booking.contact}`,
    `Номер: ${room?.name ?? booking.roomId}`,
    `Даты: ${booking.checkIn} — ${booking.checkOut}`,
    `Гостей: ${booking.guests}`,
    `Доп. услуги: ${services.length > 0 ? services.join(", ") : "нет"}`,
    `Сумма: ${booking.totalPrice.toLocaleString("ru-RU")} ₽`,
    `Статус: ${booking.status === "confirmed" ? "подтверждено" : "ожидает подтверждения"}`,
  ];

  return lines.join("\n");
}
