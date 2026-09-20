import { markNotified } from "@/lib/db/bookings";
import { recordNoun } from "@/lib/bookingLifecycle";
import { sendBookingEmail } from "@/lib/notifications/email";
import { formatBookingMessage } from "@/lib/notifications/formatMessage";
import { sendTelegramMessage } from "@/lib/notifications/telegram";
import type { BookingRecord } from "@/types";

/**
 * Уведомляет администратора одновременно в Telegram и по email.
 * Никогда не бросает исключение — сбой уведомлений не должен ронять отправку заявки.
 */
export async function notifyNewBooking(booking: BookingRecord): Promise<void> {
  const text = formatBookingMessage(booking);

  try {
    const [telegramResult, emailResult] = await Promise.allSettled([
      sendTelegramMessage(text),
      sendBookingEmail(`Новая ${recordNoun(booking.status).toLowerCase()}: ${booking.guestName}`, text),
    ]);

    if (telegramResult.status === "fulfilled" && telegramResult.value) {
      markNotified(booking.id, "telegram");
    }
    if (emailResult.status === "fulfilled" && emailResult.value) {
      markNotified(booking.id, "email");
    }
  } catch (err) {
    console.error("[notifications] Неожиданная ошибка при отправке уведомлений:", err);
  }
}
