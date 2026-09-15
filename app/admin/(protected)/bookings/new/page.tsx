import Link from "next/link";
import { redirect } from "next/navigation";
import { BookingForm } from "@/components/admin/bookings/BookingForm";
import { requireSession } from "@/lib/auth/requireSession";
import { toISODate } from "@/lib/dates";

export const dynamic = "force-dynamic";

export default async function AdminNewBookingPage() {
  const session = await requireSession();
  if (!session) {
    redirect("/admin/login");
  }

  return (
    <div className="flex flex-col gap-6">
      <div>
        <Link href="/admin/bookings" className="text-sm opacity-70 hover:opacity-100 hover:text-accent">
          ← Все брони
        </Link>
        <h1 className="mt-3 text-3xl font-semibold">Новая бронь</h1>
        <p className="mt-1 text-sm opacity-60">Для гостей, которые звонят или приходят без записи через сайт</p>
      </div>
      <BookingForm mode="create" today={toISODate(new Date())} />
    </div>
  );
}
