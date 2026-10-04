import { NextRequest, NextResponse, after } from "next/server";
import { requireSession } from "@/lib/auth/requireSession";
import { stayErrorStatus } from "@/lib/bookingQuote";
import { resolveRequestId, updateRequestNote } from "@/lib/db/bookings";
import { hotelToday } from "@/lib/dates";
import { extendRequestHold, holdMomentFromInput, type HoldExtensionError } from "@/lib/holdExtension";
import { notifyGuestEmail, withinGuestBudget } from "@/lib/notifications";
import { failureDetails, transitionRequest, updateRequest, type TransitionError, type UpdateError } from "@/lib/requestWrites";
import { resolveSiteUrl } from "@/lib/siteUrl";
import { parseBookingPatch } from "@/lib/validation";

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

const TRANSITION_ERROR_STATUS: Record<TransitionError, 404 | 409> = {
  not_found: 404,
  not_allowed: 409,
  before_check_in: 409,
  room_taken: 409,
  status_changed: 409,
};

function updateErrorStatus(error: UpdateError): 400 | 404 | 409 {
  switch (error) {
    case "not_found":
      return 404;
    case "not_editable":
    case "multiroom_edit_unavailable":
    case "edit_conflict":
      return 409;
    case "check_in_locked":
    case "rooms_locked":
    case "unknown_row":
      return 400;
    default:
      return stayErrorStatus(error);
  }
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

  const parsed = parseBookingPatch(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "invalid_input", details: parsed.error.flatten() }, { status: 400 });
  }

  // Заявка читается ПОСЛЕ последнего await, до записи в базу — внутри функций уровня заявки,
  // одним синхронным куском с проверкой занятости и самой записью в транзакции IMMEDIATE
  // (lib/requestWrites.ts, lib/holdExtension.ts). Прочитанная до чтения тела копия устаревает:
  // пока тело идёт по сети, другой запрос успевает перенести бронь, а третий — занять
  // освободившийся номер (воспроизведено в задаче 6). id в адресе — любая строка заявки
  // (задача 11): действие относится ко всей заявке.
  // Сначала — есть ли такая запись: этот отказ, как и раньше, раньше отказов по содержимому
  // действия. Сами действия ниже читают заявку заново, внутри своей транзакции.
  const requestId = resolveRequestId(bookingId);
  if (requestId === undefined) {
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }

  const action = parsed.data;
  const now = new Date();
  const today = hotelToday(now);

  if (action.type === "status") {
    const result = transitionRequest(bookingId, action.status, { today, now });
    if (!result.ok) {
      // shortages — у отказа по занятости: карточка называет категории, «нужно» и «свободно»
      return NextResponse.json(failureDetails(result), { status: TRANSITION_ERROR_STATUS[result.error] });
    }

    // Гостю уходит письмо о подтверждении и о закрытии заявки; на заезд, выезд и неявку
    // писем нет — какие именно, решает guestEmailKindFor по новому статусу.
    // Ответ ждёт отправку не дольше того же потолка, что и гость: иначе администратор
    // смотрел бы на кнопку, пока чужой почтовый сервер думает.
    const sending = notifyGuestEmail(result.booking, resolveSiteUrl(request));
    after(() => sending);
    await withinGuestBudget(sending);

    return NextResponse.json({ booking: result.booking });
  }

  if (action.type === "extend_hold") {
    const until = holdMomentFromInput(action.date, action.time);
    if (!until) {
      return NextResponse.json({ error: "invalid_input" }, { status: 400 });
    }
    // Чтение, проверки, занятость и запись — внутри extendRequestHold одним куском
    const result = extendRequestHold(bookingId, { expectedHoldUntil: action.expectedHoldUntil, until, now });
    if (!result.ok) {
      return NextResponse.json(failureDetails(result), { status: HOLD_EXTENSION_ERROR_STATUS[result.error] });
    }
    return NextResponse.json({ booking: result.booking });
  }

  if (action.type === "note") {
    return NextResponse.json({ booking: updateRequestNote(requestId, action.internalNote, now) });
  }

  // type === "details". Новое тело (задача 11, этап 3) несёт у каждого номера строку, из
  // которой он пришёл (`rowId`), и отпечаток заявки, из которой открыта форма: изменило её
  // с тех пор другое сохранение — 409, правка из второго окна не затирает свежие данные.
  // Прежнее тело — один номер без неё, из вкладки, открытой до
  // выкладки: он ложится в единственную строку, а заявку из нескольких строк не правит вовсе —
  // иначе молча убрал бы номера.
  // Гость ошибся в адресе и позвонил — администратор исправляет почту здесь, и следующее
  // письмо уходит уже на верный адрес. Повторно отправлять прежние письма не нужно:
  // гость на линии, а страницу заявки он получит от администратора ссылкой.
  const result = action.legacy
    ? updateRequest(
        bookingId,
        { ...action.edit, rooms: action.edit.rooms.map((room) => ({ ...room, rowId: requestId })) },
        { today, now, singleRoomOnly: true }
      )
    : updateRequest(bookingId, action.edit, { today, now, expectedVersion: action.expectedVersion });
  if (!result.ok) {
    // Отказ по номеру — с его порядковым номером и категорией, по занятости — все нехватки
    return NextResponse.json(failureDetails(result), { status: updateErrorStatus(result.error) });
  }
  return NextResponse.json({ booking: result.booking });
}
