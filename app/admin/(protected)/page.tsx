import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getDashboardStats, sumRevenue } from "@/lib/db/bookings";
import { hotelToday, shiftDays } from "@/lib/dates";
import { requireSession } from "@/lib/auth/requireSession";
import { LiveDashboardStats } from "@/components/admin/live/LiveDashboardStats";
import { RevenuePeriodPicker } from "@/components/admin/dashboard/RevenuePeriodPicker";
import { BookingFormClosedNotice } from "@/components/admin/legal/BookingFormClosedNotice";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Дашборд" };

export default async function AdminDashboardPage() {
  const session = await requireSession();
  if (!session) {
    redirect("/admin/login");
  }

  const today = hotelToday();
  const tomorrow = shiftDays(today, 1);

  const stats = getDashboardStats();
  const todayRevenue = sumRevenue(today, tomorrow);

  return (
    <div>
      <h1 className="text-3xl font-semibold mb-8">Дашборд</h1>
      <BookingFormClosedNotice className="mb-6" />
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <LiveDashboardStats initial={stats} />
        <RevenuePeriodPicker initialTotal={todayRevenue} />
      </div>
    </div>
  );
}
