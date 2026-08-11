import { BookingsTable } from "@/components/admin/BookingsTable";
import { listBookings } from "@/lib/db/bookings";

export const dynamic = "force-dynamic";

export default function AdminPage() {
  const bookings = listBookings();

  return (
    <main className="px-6 md:px-12 py-16 max-w-6xl mx-auto">
      <h1 className="text-3xl font-semibold mb-8">Админ-панель — брони</h1>
      <BookingsTable initialBookings={bookings} />
    </main>
  );
}
