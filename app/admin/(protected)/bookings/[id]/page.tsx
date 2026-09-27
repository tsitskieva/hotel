import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { BookingCard } from "@/components/admin/bookings/BookingCard";
import { requireSession } from "@/lib/auth/requireSession";
import { getBookingById } from "@/lib/db/bookings";
import { findGuestEmails } from "@/lib/db/guestEmails";
import { getGuestById } from "@/lib/db/guests";
import { hotelToday } from "@/lib/dates";

export const dynamic = "force-dynamic";
// Без номера/статуса записи в заголовке вкладки: они уже есть в <h1> карточки, а тянуть сюда
// отдельное чтение записи только ради <title> — лишний расход (задача 7).
export const metadata: Metadata = { title: "Заявка" };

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

  // «Сегодня» и «сейчас» берём с сервера: по «сегодня» сервер проверяет, можно ли отметить
  // заезд, по моменту — истёк ли срок удержания заявки
  const now = new Date();
  const today = hotelToday(now);
  const guest = booking.guestId ? getGuestById(booking.guestId, today) : undefined;

  return (
    <BookingCard
      key={booking.id}
      booking={booking}
      today={today}
      nowIso={now.toISOString()}
      guest={guest ? { id: guest.id, bookingsCount: guest.bookingsCount } : null}
      emails={findGuestEmails(booking.id)}
    />
  );
}
