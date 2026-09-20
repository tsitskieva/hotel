import { NextRequest, NextResponse } from "next/server";
import { siteConfig } from "@/config/site.config";
import { getBookingMode, getPendingHours } from "@/lib/bookingMode";
import { quoteStay, stayErrorStatus } from "@/lib/bookingQuote";
import { createBooking } from "@/lib/db/bookings";
import { toISODate } from "@/lib/dates";
import { notifyNewBooking } from "@/lib/notifications";
import { bookingInputSchema } from "@/lib/validation";

function formatDatesLabel(checkIn: string, checkOut: string): string {
  const fmt = (d: string) =>
    new Date(d).toLocaleDateString("ru-RU", { day: "numeric", month: "long" });
  return `${fmt(checkIn)} — ${fmt(checkOut)}`;
}

export async function POST(request: NextRequest) {
  const body = await request.json();
  const parsed = bookingInputSchema.safeParse(body);

  if (!parsed.success) {
    return NextResponse.json({ error: "invalid_input", details: parsed.error.flatten() }, { status: 400 });
  }

  const input = parsed.data;

  // Та же проверка, что при ручном создании брони в админке: номер, услуги, даты,
  // вместимость номера и свободные номера типа по каждой ночи.
  const quote = quoteStay(input, { notBefore: toISODate(new Date()) });
  if (!quote.ok) {
    return NextResponse.json({ error: quote.error }, { status: stayErrorStatus(quote.error) });
  }

  const mode = getBookingMode();
  const status = mode === "instant" ? "confirmed" : "pending";

  const booking = createBooking({ ...input, totalPrice: quote.totalPrice, status, source: "guest" });

  await notifyNewBooking(booking);

  const message =
    status === "confirmed"
      ? siteConfig.booking.messages.instant(formatDatesLabel(input.checkIn, input.checkOut))
      : siteConfig.booking.messages.pending(
          getPendingHours(),
          siteConfig.booking.contactChannels[input.contactType],
          booking.id
        );

  return NextResponse.json({ id: booking.id, status: booking.status, total: quote.totalPrice, message });
}
