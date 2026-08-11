import { siteConfig } from "@/config/site.config";
import type { BookingRecord } from "@/types";

const contactTypeLabel: Record<BookingRecord["contactType"], string> = {
  phone: "Телефон",
  telegram: "Telegram",
};

export function formatBookingMessage(booking: BookingRecord): string {
  const room = siteConfig.rooms.find((r) => r.id === booking.roomId);
  const services = booking.upsellIds
    .map((id) => siteConfig.services.find((s) => s.id === id)?.name)
    .filter(Boolean);

  const lines = [
    `Новая бронь — ${siteConfig.business.name}`,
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
