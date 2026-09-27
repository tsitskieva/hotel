import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { BookingForm } from "@/components/admin/bookings/BookingForm";
import { requireSession } from "@/lib/auth/requireSession";
import { hotelToday } from "@/lib/dates";
import { getGuestById } from "@/lib/db/guests";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Новая бронь" };

export default async function AdminNewBookingPage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const session = await requireSession();
  if (!session) {
    redirect("/admin/login");
  }

  const today = hotelToday();
  // «Новая бронь для гостя» из карточки гостя: имя и контакт подставляются, остальное — как обычно
  const { guest: guestParam } = await searchParams;
  const guestId = Number(Array.isArray(guestParam) ? guestParam[0] : guestParam);
  const guest = Number.isInteger(guestId) && guestId > 0 ? getGuestById(guestId, today) : undefined;

  return (
    <div className="flex flex-col gap-6">
      <div>
        <Link
          href={guest ? `/admin/guests/${guest.id}` : "/admin/bookings"}
          className="text-sm opacity-70 hover:opacity-100 hover:text-accent"
        >
          {guest ? `← ${guest.fullName}` : "← Все брони"}
        </Link>
        <h1 className="mt-3 text-3xl font-semibold">Новая бронь</h1>
        <p className="mt-1 text-sm opacity-60">
          {guest
            ? "Имя и контакт гостя уже подставлены"
            : "Для гостей, которые звонят или приходят без записи через сайт"}
        </p>
      </div>
      <BookingForm
        mode="create"
        today={today}
        initialGuest={guest ? { guestName: guest.fullName, contact: guest.contact } : undefined}
      />
    </div>
  );
}
