import { NextRequest, NextResponse, after } from "next/server";
import { siteConfig } from "@/config/site.config";
import { getBookingMode } from "@/lib/bookingMode";
import { quoteStay, stayErrorStatus } from "@/lib/bookingQuote";
import { createBooking } from "@/lib/db/bookings";
import { hotelToday, toSqliteTimestamp } from "@/lib/dates";
import {
  RESPONSE_HOURS,
  computeRequestHold,
  formatHoldDate,
  formatHoldMoment,
  formatHoldTime,
} from "@/lib/roomHold";
import type { RequestHold } from "@/lib/roomHold";
import { notifyGuestEmail, notifyNewBooking, withinGuestBudget } from "@/lib/notifications";
import { resolveSiteUrl } from "@/lib/siteUrl";
import { guestBookingInputSchema } from "@/lib/validation";

/**
 * Даты в сообщении гостю. `timeZone: "UTC"` обязателен: `new Date("2026-09-21")` — это
 * полночь UTC, и печать в поясе сервера западнее UTC показала бы гостю «20 сентября»
 * вместо 21-го. Календарная дата не должна зависеть ни от какого пояса.
 */
function formatDatesLabel(checkIn: string, checkOut: string): string {
  const fmt = (d: string) =>
    new Date(`${d}T00:00:00Z`).toLocaleDateString("ru-RU", {
      timeZone: "UTC",
      day: "numeric",
      month: "long",
    });
  return `${fmt(checkIn)} — ${fmt(checkOut)}`;
}

/**
 * Текст после отправки заявки. Ветка выбирается по `withinResponseTime`, а не по сроку
 * удержания: это разные вещи. Обещание «свяжемся после {начало окна}» — правда только
 * тогда, когда администратор в ближайший срок ответа действительно не работает; при
 * круглосуточном разборе перерыва нет, и гость должен увидеть обычный текст, хотя
 * номер при этом придержан до конца следующих суток.
 */
function requestMessage(hold: RequestHold, id: number, channelLabel: string, now: Date): string {
  const messages = siteConfig.booking.messages;

  if (hold.withinResponseTime) {
    return messages.request({
      id,
      channelLabel,
      // Без точки: «ч» — сокращение единицы измерения, точку в конце ставит сам текст
      responseLabel: `${RESPONSE_HOURS} ч`,
      holdLabel: formatHoldMoment(hold.until, now),
    });
  }

  return messages.requestDeferred({
    id,
    channelLabel,
    replyDate: formatHoldDate(hold.replyWindowStart),
    windowStart: formatHoldTime(hold.replyWindowStart),
    holdTime: formatHoldTime(hold.until),
    holdDate: formatHoldDate(hold.until),
  });
}

export async function POST(request: NextRequest) {
  const body = await request.json();
  const parsed = guestBookingInputSchema.safeParse(body);

  if (!parsed.success) {
    return NextResponse.json({ error: "invalid_input", details: parsed.error.flatten() }, { status: 400 });
  }

  const input = parsed.data;

  // Та же проверка, что при ручном создании брони в админке: номер, услуги, даты,
  // вместимость номера и свободные номера типа по каждой ночи.
  const quote = quoteStay(input, { notBefore: hotelToday() });
  if (!quote.ok) {
    return NextResponse.json({ error: quote.error }, { status: stayErrorStatus(quote.error) });
  }

  const mode = getBookingMode();
  const status = mode === "instant" ? "confirmed" : "pending";

  // Срок удержания считается один раз: этот же момент и записывается в заявку, и обещается
  // гостю. Второй расчёт у границы окна дал бы другое окно — и обещание разошлось бы с базой.
  const now = new Date();
  const hold = status === "pending" ? computeRequestHold(now) : null;

  const booking = createBooking({
    ...input,
    totalPrice: quote.totalPrice,
    status,
    source: "guest",
    holdUntil: hold ? toSqliteTimestamp(hold.until) : null,
  });

  // Письмо гостю и письмо администратору уходят параллельно, и ответ ждёт только первое —
  // не дольше общего потолка (lib/notifications/index.ts). Заявка уже принята: гость не должен
  // ждать чужой почтовый сервер. Что не успело, доживает после ответа и дописывает свой
  // настоящий исход в историю писем, поэтому администратор увидит в карточке итог, а не
  // «не удалось» по факту одного лишь истёкшего ожидания.
  const guestEmail = notifyGuestEmail(booking, resolveSiteUrl(request));
  const sending = Promise.allSettled([notifyNewBooking(booking), guestEmail]);
  after(() => sending);

  const emailOutcome = await withinGuestBudget(guestEmail);

  const message = hold
    ? requestMessage(hold, booking.id, siteConfig.booking.contactChannels[input.contactType], now)
    : siteConfig.booking.messages.instant(formatDatesLabel(input.checkIn, input.checkOut));

  return NextResponse.json({
    id: booking.id,
    status: booking.status,
    total: quote.totalPrice,
    message,
    // Токен своей заявки — по нему гость открывает её страницу. Адрес собирает клиент
    // через lib/guestLink.ts: форма ссылок описана там одним местом.
    requestToken: booking.guestToken,
    /**
     * Адрес, на который письмо действительно ушло, — иначе null. Экран успеха обещает
     * письмо только по этому полю: обещать письмо, которого не будет, нельзя.
     */
    emailSentTo: emailOutcome === "sent" ? booking.contactEmail : null,
  });
}
