import { notFound, redirect } from "next/navigation";
import { BookingCard } from "@/components/admin/bookings/BookingCard";
import { requireSession } from "@/lib/auth/requireSession";
import { getBookingById } from "@/lib/db/bookings";
import { getGuestById } from "@/lib/db/guests";
import { toISODate } from "@/lib/dates";

export const dynamic = "force-dynamic";

export default async function AdminBookingPage({ params }: { params: Promise<{ id: string }> }) {
  const session = await requireSession();
  if (!session) {
    redirect("/admin/login");
  }

  const { id } = await params;
  const bookingId = Number(id);
  const booking = Number.isInteger(bookingId) ? getBookingById(bookingId) : undefined;
  if (!booking) {
    notFound();
  }

  // «Сегодня» берём с сервера — по нему же сервер проверяет, можно ли отметить заезд
  const today = toISODate(new Date());
  const guest = booking.guestId ? getGuestById(booking.guestId, today) : undefined;

  return (
    <BookingCard
      key={booking.id}
      booking={booking}
      today={today}
      guest={guest ? { id: guest.id, bookingsCount: guest.bookingsCount } : null}
    />
  );
}
