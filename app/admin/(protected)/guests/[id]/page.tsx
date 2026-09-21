import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { formatDate, formatPrice } from "@/components/booking/formatting";
import { BookingsTable } from "@/components/admin/BookingsTable";
import { CONTACT_TYPE_LABELS, contactHref, formatTimestampDate } from "@/components/admin/bookings/bookingFormat";
import { GuestNotes } from "@/components/admin/guests/GuestNotes";
import { RepeatGuestBadge } from "@/components/admin/guests/RepeatGuestBadge";
import { requireSession } from "@/lib/auth/requireSession";
import { hotelToday } from "@/lib/dates";
import { findBookingsByGuest } from "@/lib/db/bookings";
import { getGuestById } from "@/lib/db/guests";

export const dynamic = "force-dynamic";

function Stat({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="bg-card rounded-2xl shadow-sm p-4">
      <p className="text-xs opacity-60">{label}</p>
      <p className="mt-1 text-xl font-semibold font-heading">{value}</p>
    </div>
  );
}

export default async function AdminGuestPage({ params }: { params: Promise<{ id: string }> }) {
  const session = await requireSession();
  if (!session) {
    redirect("/admin/login");
  }

  const { id } = await params;
  const guestId = Number(id);
  const guest = Number.isInteger(guestId) ? getGuestById(guestId, hotelToday()) : undefined;
  if (!guest) {
    notFound();
  }

  const bookings = findBookingsByGuest(guest.id);
  const href = contactHref(guest.contactType, guest.contact);
  // Один контакт, разные имена: бронировал родственник или имя написали иначе — видно сразу
  const otherNames = [...new Set(bookings.map((b) => b.guestName))].filter((name) => name !== guest.fullName);

  return (
    <div className="flex flex-col gap-6">
      <div>
        <Link href="/admin/guests" className="text-sm opacity-70 hover:opacity-100 hover:text-accent">
          ← Все гости
        </Link>
        <div className="mt-3 flex flex-wrap items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="text-3xl font-semibold">{guest.fullName}</h1>
            {guest.bookingsCount > 1 && <RepeatGuestBadge count={guest.bookingsCount} />}
          </div>
          <Link
            href={`/admin/bookings/new?guest=${guest.id}`}
            className="rounded-xl bg-accent text-white px-5 py-2.5 text-sm font-medium hover:brightness-110 transition"
          >
            Новая бронь для гостя
          </Link>
        </div>
        <p className="mt-2 text-sm break-words">
          {CONTACT_TYPE_LABELS[guest.contactType]}:{" "}
          {href ? (
            <a
              href={href}
              target={guest.contactType === "telegram" ? "_blank" : undefined}
              rel={guest.contactType === "telegram" ? "noopener noreferrer" : undefined}
              className="text-accent underline underline-offset-2"
            >
              {guest.contact}
            </a>
          ) : (
            guest.contact
          )}
        </p>
        {otherNames.length > 0 && (
          <p className="mt-1 text-sm opacity-60">Другие имена в обращениях: {otherNames.join(", ")}</p>
        )}
      </div>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Обращений" value={guest.bookingsCount} />
        <Stat label="Проживаний" value={guest.staysCount} />
        <Stat label="Доход от гостя" value={formatPrice(guest.revenue)} />
        <Stat
          label={guest.nextCheckIn ? "Ближайший заезд" : "Последнее обращение"}
          value={
            guest.nextCheckIn
              ? formatDate(guest.nextCheckIn)
              : guest.lastRequestAt
                ? formatTimestampDate(guest.lastRequestAt)
                : "—"
          }
        />
      </div>

      <GuestNotes guestId={guest.id} notes={guest.notes} />

      <section className="flex flex-col gap-3">
        <h2 className="text-xl font-semibold">История обращений</h2>
        {bookings.length === 0 ? (
          <p className="text-sm opacity-60">Обращений с этим контактом больше нет.</p>
        ) : (
          <BookingsTable bookings={bookings} showGuest={false} nowIso={new Date().toISOString()} />
        )}
      </section>
    </div>
  );
}
