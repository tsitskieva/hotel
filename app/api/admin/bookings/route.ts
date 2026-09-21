import { NextRequest, NextResponse, after } from "next/server";
import { requireSession } from "@/lib/auth/requireSession";
import { BOOKINGS_PAGE_SIZE, parseBookingQuery } from "@/lib/bookingFilters";
import { quoteStay, stayErrorStatus } from "@/lib/bookingQuote";
import { createBooking, findBookings } from "@/lib/db/bookings";
import { hotelToday } from "@/lib/dates";
import { notifyGuestEmail, withinGuestBudget } from "@/lib/notifications";
import { holdUntilForNewRecord } from "@/lib/roomHold";
import { resolveSiteUrl } from "@/lib/siteUrl";
import { adminBookingCreateSchema } from "@/lib/validation";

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

  const parsed = adminBookingCreateSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "invalid_input", details: parsed.error.flatten() }, { status: 400 });
  }

  const { status, internalNote, ...stay } = parsed.data;
  const today = hotelToday();

  // «Гость заехал» при создании — только для заселения прямо сейчас
  if (status === "checked_in" && stay.checkIn !== today) {
    return NextResponse.json({ error: "check_in_not_today" }, { status: 400 });
  }

  const quote = quoteStay(stay, { notBefore: today });
  if (!quote.ok) {
    return NextResponse.json({ error: quote.error }, { status: stayErrorStatus(quote.error) });
  }

  // Заявка, созданная вручную, держит номер по тому же правилу, что заявка с сайта:
  // гость, позвонивший в 19:30, ничем не отличается от гостя, отправившего форму в 19:30.
  // Если администратор готов ответить сразу — он сразу её и подтверждает.
  const booking = createBooking({
    ...stay,
    totalPrice: quote.totalPrice,
    status,
    source: "admin",
    internalNote,
    holdUntil: holdUntilForNewRecord(status),
  });

  const sending = notifyGuestEmail(booking, resolveSiteUrl(request));
  after(() => sending);
  await withinGuestBudget(sending);

  return NextResponse.json({ booking }, { status: 201 });
}
