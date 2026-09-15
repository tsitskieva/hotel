import { redirect } from "next/navigation";
import { BookingsTable } from "@/components/admin/BookingsTable";
import { requireSession } from "@/lib/auth/requireSession";
import { listBookings } from "@/lib/db/bookings";

export const dynamic = "force-dynamic";

export default async function AdminBookingsPage() {
  const session = await requireSession();
  if (!session) {
    redirect("/admin/login");
  }

  const bookings = listBookings();

  return (
    <div>
      <h1 className="text-3xl font-semibold mb-8">Брони</h1>
      <BookingsTable initialBookings={bookings} />
    </div>
  );
}
