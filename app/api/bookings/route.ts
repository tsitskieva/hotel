import { NextRequest, NextResponse, after } from "next/server";
import { siteConfig } from "@/config/site.config";
import { getBookingMode } from "@/lib/bookingMode";
import { getMaxRoomsPerRequest } from "@/lib/db/bookingFormSettings";
import { getServiceById } from "@/lib/db/services";
import { guestRequestRooms } from "@/lib/requestServices";
import { stayErrorStatus } from "@/lib/bookingQuote";
import { responseTimeLabel } from "@/components/booking/formatting";
import { bookingWindow } from "@/lib/availability";
import { toSqliteTimestamp } from "@/lib/dates";
import {
  RESPONSE_HOURS,
  computeRequestHold,
  formatHoldDate,
  formatHoldMoment,
  formatHoldTime,
} from "@/lib/roomHold";
import type { RequestHold } from "@/lib/roomHold";
import { notifyGuestEmail, notifyNewBooking, withinGuestBudget } from "@/lib/notifications";
import { parseAcceptedEditions } from "@/lib/documentAcceptance";
import { createGuestRequest, failureDetails } from "@/lib/requestWrites";
import { resolveSiteUrl } from "@/lib/siteUrl";
import { parseGuestRequest } from "@/lib/validation";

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
function requestMessage(hold: RequestHold, id: number, roomsCount: number, now: Date): string {
  const messages = siteConfig.booking.messages;

  if (hold.withinResponseTime) {
    return messages.request({
      id,
      // Та же подпись, что на шаге контактов (BookingSummaryCard) — «2 часа», не «2 ч»
      responseLabel: responseTimeLabel(RESPONSE_HOURS),
      holdLabel: formatHoldMoment(hold.until, now),
      roomsCount,
    });
  }

  return messages.requestDeferred({
    id,
    replyDate: formatHoldDate(hold.replyWindowStart),
    windowStart: formatHoldTime(hold.replyWindowStart),
    holdTime: formatHoldTime(hold.until),
    holdDate: formatHoldDate(hold.until),
    roomsCount,
  });
}

export async function POST(request: NextRequest) {
  const body = await request.json();
  // Прежнее тело (один номер) или новое с `rooms` — lib/validation.ts; номеров не больше
  // предела из настройки владельца, в каждом — взрослый
  const parsed = parseGuestRequest(body, { maxRooms: getMaxRoomsPerRequest() });

  if (!parsed.success) {
    return NextResponse.json({ error: "invalid_input", details: parsed.error.flatten() }, { status: 400 });
  }
  // Номера редакций, показанных гостю. Без них записать согласие не с чего, и заявка не принимается. Форма, открытая до этапа 3, поля не присылает и показывает на
  // такой отказ свою строку «Проверьте данные и попробуйте ещё раз»: сообщения сервера она зрячему гостю не выводит, её черновик переживает обновление страницы
  const accepted = parseAcceptedEditions(body);
  if (!accepted.ok) {
    return accepted.reason === "missing"
      ? NextResponse.json({ error: "documents_not_accepted" }, { status: 409 })
      : NextResponse.json({ error: "invalid_input" }, { status: 400 });
  }

  // Услуга всей заявки считается один раз, даже если вкладка поставила её в каждый номер: владелец мог сменить признак, пока она открыта.
  // Признак читается здесь же, без await до записи (правило 6)
  const input = { ...parsed.data, rooms: guestRequestRooms(parsed.data.rooms, (id) => getServiceById(id)?.bookingScope === "request") };

  const mode = getBookingMode();
  const status = mode === "instant" ? "confirmed" : "pending";

  // Срок удержания считается один раз: этот же момент и записывается в заявку, и обещается
  // гостю. Второй расчёт у границы окна дал бы другое окно — и обещание разошлось бы с базой.
  const now = new Date();
  const hold = status === "pending" ? computeRequestHold(now) : null;

  // Та же проверка, что при ручном создании брони в админке: номер, услуги, даты,
  // вместимость номера и свободные номера типа по каждой ночи — и запись, одним куском
  // в транзакции (lib/requestWrites.ts). Прошлое и горизонт — общие с админкой (bookingWindow).
  const created = createGuestRequest(
    {
      ...input,
      status,
      source: "guest",
      holdUntil: hold ? toSqliteTimestamp(hold.until) : null,
    },
    accepted.value,
    { ...bookingWindow(now), now }
  );
  if (!created.ok) {
    // Документ сменился или ещё не опубликован: не записано ничего, гость подтверждает согласие заново
    if (created.error === "documents_changed" || created.error === "documents_unavailable") {
      return NextResponse.json(failureDetails(created), { status: 409 });
    }
    // «Всё или ничего»: не записано ничего. Кроме кода отказа — какой номер и какая категория
    // не прошли, а у занятости все нехватки (`shortages`: сколько нужно и сколько свободно)
    return NextResponse.json(failureDetails(created), { status: stayErrorStatus(created.error) });
  }
  const booking = created.booking;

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
    ? requestMessage(hold, booking.id, input.rooms.length, now)
    : siteConfig.booking.messages.instant(formatDatesLabel(input.checkIn, input.checkOut));

  return NextResponse.json({
    id: booking.id,
    status: booking.status,
    total: created.totalPrice,
    roomsCount: input.rooms.length,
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
