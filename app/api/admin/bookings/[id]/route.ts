import { NextRequest, NextResponse, after } from "next/server";
import { requireSession } from "@/lib/auth/requireSession";
import { isEditableStatus, transitionBlocker } from "@/lib/bookingLifecycle";
import { quoteStay, stayErrorStatus } from "@/lib/bookingQuote";
import {
  getBookingById,
  transitionBookingStatus,
  updateBookingDetails,
  updateBookingNote,
} from "@/lib/db/bookings";
import { hotelToday } from "@/lib/dates";
import { extendRequestHold, holdMomentFromInput, type HoldExtensionError } from "@/lib/holdExtension";
import { notifyGuestEmail, withinGuestBudget } from "@/lib/notifications";
import { resolveSiteUrl } from "@/lib/siteUrl";
import { bookingPatchSchema } from "@/lib/validation";
import type { BookingRecord } from "@/types";

/** Неверный срок — ошибка запроса; заявку или номер изменили другие — конфликт */
const HOLD_EXTENSION_ERROR_STATUS: Record<HoldExtensionError, 400 | 404 | 409> = {
  not_found: 404,
  hold_in_past: 400,
  hold_not_later: 400,
  hold_after_check_in: 400,
  status_changed: 409,
  hold_changed: 409,
  room_taken: 409,
};

function sameStay(booking: BookingRecord, next: Pick<BookingRecord, "roomId" | "checkIn" | "checkOut" | "guests" | "upsellIds">) {
  const services = (ids: string[]) => [...ids].sort().join(",");
  return (
    booking.roomId === next.roomId &&
    booking.checkIn === next.checkIn &&
    booking.checkOut === next.checkOut &&
    booking.guests === next.guests &&
    services(booking.upsellIds) === services(next.upsellIds)
  );
}

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await requireSession();
  if (!session) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const { id } = await params;
  const bookingId = Number(id);

  if (!Number.isInteger(bookingId)) {
    return NextResponse.json({ error: "invalid_id" }, { status: 400 });
  }

  const parsed = bookingPatchSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "invalid_input", details: parsed.error.flatten() }, { status: 400 });
  }

  // Запись читается ПОСЛЕ последнего await, до записи в базу — одним синхронным куском с
  // проверкой занятости и самой записью. Прочитанная до чтения тела копия устаревает: пока
  // тело идёт по сети, другой запрос успевает перенести бронь, а третий — занять освободившийся
  // номер, и проверка по старым датам пропускает перебронирование (воспроизведено в задаче 6).
  // Ниже по ветке «status» и «details» до записи await нет — и добавлять его туда нельзя.
  const booking = getBookingById(bookingId);
  if (!booking) {
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }

  const action = parsed.data;
  const today = hotelToday();

  if (action.type === "status") {
    const blocker = transitionBlocker(booking, action.status, today);
    if (blocker) {
      return NextResponse.json({ error: blocker }, { status: 409 });
    }
    // Подтверждать нечего, если номер уже занят. Заявка с истёкшим сроком удержания
    // (раздел 9.1) номер больше не держит, и за это время его могли занять; своя же
    // заявка из проверки исключена, поэтому для не истёкшей заявки условие не срабатывает
    // никогда — отдельной ветки «истёкшая/не истёкшая» здесь не нужно.
    if (booking.status === "pending" && action.status === "confirmed") {
      const quote = quoteStay(booking, { excludeBookingId: bookingId, requireActive: false });
      if (!quote.ok && quote.error === "unavailable") {
        return NextResponse.json({ error: "room_taken" }, { status: 409 });
      }
    }
    const updated = transitionBookingStatus(bookingId, booking.status, action.status);
    if (!updated) {
      // Кто-то успел изменить статус между чтением и записью
      return NextResponse.json({ error: "status_changed" }, { status: 409 });
    }

    // Гостю уходит письмо о подтверждении и о закрытии заявки; на заезд, выезд и неявку
    // писем нет — какие именно, решает guestEmailKindFor по новому статусу.
    // Ответ ждёт отправку не дольше того же потолка, что и гость: иначе администратор
    // смотрел бы на кнопку, пока чужой почтовый сервер думает.
    const sending = notifyGuestEmail(updated, resolveSiteUrl(request));
    after(() => sending);
    await withinGuestBudget(sending);

    return NextResponse.json({ booking: updated });
  }

  if (action.type === "extend_hold") {
    const until = holdMomentFromInput(action.date, action.time);
    if (!until) {
      return NextResponse.json({ error: "invalid_input" }, { status: 400 });
    }
    // Чтение, проверки, занятость и запись — внутри extendRequestHold одним куском
    const result = extendRequestHold(bookingId, { expectedHoldUntil: action.expectedHoldUntil, until });
    if (!result.ok) {
      return NextResponse.json({ error: result.error }, { status: HOLD_EXTENSION_ERROR_STATUS[result.error] });
    }
    return NextResponse.json({ booking: result.booking });
  }

  if (action.type === "note") {
    return NextResponse.json({ booking: updateBookingNote(bookingId, action.internalNote) });
  }

  // type === "details"
  if (!isEditableStatus(booking.status)) {
    return NextResponse.json({ error: "not_editable" }, { status: 409 });
  }

  const details = {
    roomId: action.roomId,
    checkIn: action.checkIn,
    checkOut: action.checkOut,
    guests: action.guests,
    upsellIds: action.upsellIds,
    guestName: action.guestName,
    contact: action.contact,
    // Гость ошибся в адресе и позвонил — администратор исправляет почту здесь, и следующее
    // письмо уходит уже на верный адрес. Повторно отправлять прежние письма не нужно:
    // гость на линии, а страницу заявки он получит от администратора ссылкой.
    contactEmail: action.contactEmail,
  };
  if (booking.status === "checked_in" && details.checkIn !== booking.checkIn) {
    return NextResponse.json({ error: "check_in_locked" }, { status: 400 });
  }

  // Имя или контакт — без пересчёта: сумма брони по прежним ценам не должна меняться сама.
  // Номер, даты, гости или услуги — заново проверяем свободные номера и считаем по текущим ценам.
  let totalPrice = booking.totalPrice;
  if (!sameStay(booking, details)) {
    const quote = quoteStay(details, {
      excludeBookingId: bookingId,
      notBefore: details.checkIn !== booking.checkIn ? today : undefined,
      requireActive: false,
    });
    if (!quote.ok) {
      return NextResponse.json({ error: quote.error }, { status: stayErrorStatus(quote.error) });
    }
    totalPrice = quote.totalPrice;
  }

  return NextResponse.json({ booking: updateBookingDetails(bookingId, { ...details, totalPrice }) });
}
