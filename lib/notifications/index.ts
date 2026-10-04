import { markAdminEmailNotified } from "@/lib/db/bookings";
import { logGuestEmail } from "@/lib/db/guestEmails";
import { recordNoun } from "@/lib/bookingLifecycle";
import { sendBookingEmail, sendMail } from "@/lib/notifications/email";
import { buildGuestEmail, guestEmailKindFor } from "@/lib/notifications/guestEmail";
import { formatBookingMessage } from "@/lib/notifications/formatMessage";
import type { BookingRecord, GuestEmailOutcome } from "@/types";

/**
 * Уведомления по заявке — раздел 9 файла состояния. Канал один: почта.
 *
 * Ни одна функция здесь не бросает исключение. Заявка принимается независимо от того, ушло
 * письмо или нет: гость не должен терять поездку из-за чужого почтового сервера.
 */

/**
 * Сколько гость ждёт письма. Ровно столько на всё: не успели — заявка всё равно принята,
 * экран успеха письма не обещает, а сама отправка продолжается в фоне (см. after() в роуте)
 * и дописывает свой настоящий исход в историю.
 */
export const GUEST_EMAIL_BUDGET_MS = 5_000;

/**
 * Уведомляет администратора о новой заявке по email.
 *
 * Сообщение в Telegram убрано 21 сентября 2026 (раздел 9 файла состояния): письмо
 * администратору приходило и так, а дублирующий канал на мессенджере, который в России
 * работает с перебоями, требовал отдельного бота у каждого отеля.
 */
export async function notifyNewBooking(booking: BookingRecord): Promise<void> {
  try {
    const subject = `Новая ${recordNoun(booking).toLowerCase()}: ${booking.guestName}`;
    if (await sendBookingEmail(subject, formatBookingMessage(booking))) {
      markAdminEmailNotified(booking.requestId);
    }
  } catch (err) {
    console.error("[notifications] Неожиданная ошибка при отправке уведомления:", err);
  }
}

/**
 * Письмо гостю по текущему статусу заявки: принята, подтверждена, закрыта. Остальные
 * статусы писем не шлют, и `null` означает именно это, а не ошибку.
 *
 * `siteUrl` приходит снаружи (lib/siteUrl.ts): без адреса сайта ссылку на заявку не собрать,
 * а письмо про заявку без ссылки на заявку гостю бесполезно.
 */
export async function notifyGuestEmail(
  booking: BookingRecord,
  siteUrl: string | null
): Promise<GuestEmailOutcome | null> {
  const address = booking.contactEmail;
  const kind = guestEmailKindFor(booking.status);
  // Гость почту не оставил — отправлять некуда, и записывать в историю нечего
  if (!address || !kind) return null;

  let outcome: GuestEmailOutcome = "failed";
  try {
    if (!siteUrl) {
      // Адрес сайта не задан — ссылку собрать не из чего. Для администратора это то же
      // самое, что ненастроенная почта: отправлять было нечем. Причину называет lib/siteUrl.ts.
      outcome = "unconfigured";
    } else {
      outcome = await sendMail({ to: address, ...buildGuestEmail(booking, kind, siteUrl) });
    }
  } catch (err) {
    console.error("[notifications] Неожиданная ошибка при отправке письма гостю:", err);
  }

  try {
    // На якорь: история писем — одна на заявку (задача 11)
    logGuestEmail({ bookingId: booking.requestId, kind, outcome, address });
  } catch (err) {
    console.error("[notifications] Не удалось записать историю письма:", err);
  }

  return outcome;
}

/**
 * Ждёт отправку не дольше отведённого гостю времени. `null` — не успела: обещать письмо
 * на экране успеха в этом случае нельзя, но и считать его неотправленным рано.
 */
export async function withinGuestBudget<T>(promise: Promise<T>): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const budget = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), GUEST_EMAIL_BUDGET_MS);
  });

  try {
    return await Promise.race([promise, budget]);
  } finally {
    clearTimeout(timer);
  }
}
