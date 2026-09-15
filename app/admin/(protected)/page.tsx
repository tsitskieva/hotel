import { redirect } from "next/navigation";
import { siteConfig } from "@/config/site.config";
import { listBookings, sumRevenue } from "@/lib/db/bookings";
import { toISODate } from "@/lib/dates";
import { computeFreeUnitsOn } from "@/lib/rooms/occupancy";
import { requireSession } from "@/lib/auth/requireSession";
import { StatCard } from "@/components/admin/dashboard/StatCard";
import { RevenuePeriodPicker } from "@/components/admin/dashboard/RevenuePeriodPicker";

export const dynamic = "force-dynamic";

export default async function AdminDashboardPage() {
  const session = await requireSession();
  if (!session) {
    redirect("/admin/login");
  }

  const bookings = listBookings();
  const now = new Date();
  const today = toISODate(now);
  const tomorrow = toISODate(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1));

  const checkInsToday = bookings.filter(
    (b) => b.checkIn === today && (b.status === "confirmed" || b.status === "pending")
  ).length;
  const checkOutsToday = bookings.filter(
    (b) => b.checkOut === today && (b.status === "confirmed" || b.status === "pending")
  ).length;
  const freeUnits = computeFreeUnitsOn(siteConfig.rooms, bookings, today);
  const newRequests = bookings.filter((b) => b.status === "pending").length;
  const todayRevenue = sumRevenue(today, tomorrow);

  return (
    <div>
      <h1 className="text-3xl font-semibold mb-8">Дашборд</h1>
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard label="Заезды сегодня" value={checkInsToday} />
        <StatCard label="Выезды сегодня" value={checkOutsToday} />
        <StatCard
          label="Свободно номеров"
          value={freeUnits}
          hint={`из ${siteConfig.rooms.reduce((sum, r) => sum + r.unitsCount, 0)}`}
        />
        <StatCard label="Новых заявок" value={newRequests} />
        <RevenuePeriodPicker initialTotal={todayRevenue} />
      </div>
    </div>
  );
}
