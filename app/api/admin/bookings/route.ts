import { NextRequest, NextResponse, after } from "next/server";
import { requireSession } from "@/lib/auth/requireSession";
import { BOOKINGS_PAGE_SIZE, parseBookingQuery } from "@/lib/bookingFilters";
import { bookingWindow } from "@/lib/availability";
import { stayErrorStatus } from "@/lib/bookingQuote";
import { findBookings } from "@/lib/db/bookings";
import { hotelToday } from "@/lib/dates";
import { notifyGuestEmail, withinGuestBudget } from "@/lib/notifications";
import { createRequest, failureDetails } from "@/lib/requestWrites";
import { holdUntilForNewRecord } from "@/lib/roomHold";
import { resolveSiteUrl } from "@/lib/siteUrl";
import { parseAdminRequestCreate } from "@/lib/validation";

export async function GET(request: NextRequest) {
  const session = await requireSession();
  if (!session) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const { filters, page } = parseBookingQuery((key) => request.nextUrl.searchParams.get(key) ?? undefined);
  const { bookings, total } = findBookings(filters, {
    limit: BOOKINGS_PAGE_SIZE,
    offset: (page - 1) * BOOKINGS_PAGE_SIZE,
  });
  return NextResponse.json({ bookings, total, page, pageSize: BOOKINGS_PAGE_SIZE });
}

/**
 * Ручное создание брони: гость позвонил или пришёл без записи. Администратору уведомление
 * не отправляется — он сам её и создал. Гостю письмо уходит, если администратор записал его
 * почту: по начальному статусу — о приёме заявки либо о подтверждении брони.
 */
export async function POST(request: NextRequest) {
  const session = await requireSession();
  if (!session) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  // Прежнее тело (один номер) или новое с `rooms` из любого числа номеров — lib/validation.ts;
  // предел — свободные номера, его проверяет createRequest (задача 11, этап 3)
  const parsed = parseAdminRequestCreate(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "invalid_input", details: parsed.error.flatten() }, { status: 400 });
  }

  const { status, internalNote, ...stay } = parsed.data;
  const now = new Date();
  const today = hotelToday(now);

  // «Гость заехал» при создании — только для заселения прямо сейчас
  if (status === "checked_in" && stay.checkIn !== today) {
    return NextResponse.json({ error: "check_in_not_today" }, { status: 400 });
  }

  // Заявка, созданная вручную, держит номер по тому же правилу, что заявка с сайта:
  // гость, позвонивший в 19:30, ничем не отличается от гостя, отправившего форму в 19:30.
  // Если администратор готов ответить сразу — он сразу её и подтверждает.
  // Проверка номеров и запись — одним куском в транзакции (lib/requestWrites.ts).
  const created = createRequest(
    { ...stay, status, source: "admin", internalNote, holdUntil: holdUntilForNewRecord(status, now) },
    // Прошлое и горизонт — общие с заявкой с сайта (bookingWindow)
    { ...bookingWindow(now), now }
  );
  if (!created.ok) {
    // Какой номер не прошёл и, у занятости, каких категорий не хватило — форма называет их
    return NextResponse.json(failureDetails(created), { status: stayErrorStatus(created.error) });
  }
  const booking = created.booking;

  const sending = notifyGuestEmail(booking, resolveSiteUrl(request));
  after(() => sending);
  await withinGuestBudget(sending);

  return NextResponse.json({ booking }, { status: 201 });
}
