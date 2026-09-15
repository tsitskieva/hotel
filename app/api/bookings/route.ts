import { NextRequest, NextResponse } from "next/server";
import { siteConfig } from "@/config/site.config";
import { getBookingMode, getPendingHours } from "@/lib/bookingMode";
import { createBooking, getBookedRanges } from "@/lib/db/bookings";
import { toISODate } from "@/lib/dates";
import { notifyNewBooking } from "@/lib/notifications";
import { calculateTotal, nightsBetween } from "@/lib/pricing";
import { bookingInputSchema } from "@/lib/validation";

function rangesOverlap(aStart: string, aEnd: string, bStart: string, bEnd: string): boolean {
  return aStart < bEnd && bStart < aEnd;
}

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

  const room = siteConfig.rooms.find((r) => r.id === input.roomId);
  if (!room) {
    return NextResponse.json({ error: "unknown_room" }, { status: 400 });
  }

  const unknownService = input.upsellIds.find(
    (id) => !siteConfig.services.some((s) => s.id === id)
  );
  if (unknownService) {
    return NextResponse.json({ error: "unknown_service" }, { status: 400 });
  }

  const today = toISODate(new Date());
  if (input.checkIn >= input.checkOut) {
    return NextResponse.json({ error: "invalid_dates" }, { status: 400 });
  }
  if (input.checkIn < today) {
    return NextResponse.json({ error: "past_date" }, { status: 400 });
  }

  const bookedRanges = getBookedRanges(input.roomId);
  const hasOverlap = bookedRanges.some((range) =>
    rangesOverlap(input.checkIn, input.checkOut, range.checkIn, range.checkOut)
  );
  if (hasOverlap) {
    return NextResponse.json({ error: "unavailable" }, { status: 409 });
  }

  const nights = nightsBetween(input.checkIn, input.checkOut);
  const selectedServices = siteConfig.services.filter((s) => input.upsellIds.includes(s.id));
  const totalPrice = calculateTotal({
    pricePerNight: room.pricePerNight,
    nights,
    guests: input.guests,
    services: selectedServices,
  });

  const mode = getBookingMode();
  const status = mode === "instant" ? "confirmed" : "pending";

  const booking = createBooking({ ...input, totalPrice, status });

  await notifyNewBooking(booking);

  const message =
    status === "confirmed"
      ? siteConfig.booking.messages.instant(formatDatesLabel(input.checkIn, input.checkOut))
      : siteConfig.booking.messages.pending(getPendingHours());

  return NextResponse.json({ id: booking.id, status: booking.status, total: totalPrice, message });
}
