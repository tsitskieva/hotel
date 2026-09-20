import { redirect } from "next/navigation";
import { getDashboardCounts, sumRevenue } from "@/lib/db/bookings";
import { getActiveRooms } from "@/lib/rooms";
import { toISODate } from "@/lib/dates";
import { requireSession } from "@/lib/auth/requireSession";
import { StatCard } from "@/components/admin/dashboard/StatCard";
import { RevenuePeriodPicker } from "@/components/admin/dashboard/RevenuePeriodPicker";

export const dynamic = "force-dynamic";

export default async function AdminDashboardPage() {
  const session = await requireSession();
  if (!session) {
    redirect("/admin/login");
  }

  const now = new Date();
  const today = toISODate(now);
  const tomorrow = toISODate(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1));

  const counts = getDashboardCounts(today);
  const rooms = getActiveRooms();
  const totalUnits = rooms.reduce((sum, r) => sum + r.unitsCount, 0);
  // Нижняя граница 0 на случай перебронирования сверх unitsCount в старых данных
  const freeUnits = rooms.reduce(
    (sum, room) => sum + Math.max(0, room.unitsCount - (counts.occupiedByRoom[room.id] ?? 0)),
    0
  );
  const todayRevenue = sumRevenue(today, tomorrow);

  return (
    <div>
      <h1 className="text-3xl font-semibold mb-8">Дашборд</h1>
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard label="Заезды сегодня" value={counts.arrivals} />
        <StatCard label="Выезды сегодня" value={counts.departures} />
        <StatCard
          label="Свободно номеров"
          value={freeUnits}
          hint={`из ${totalUnits} · Шахматка →`}
          href="/admin/chessboard"
        />
        <StatCard
          label="Новых заявок"
          value={counts.newRequests}
          hint={counts.newRequests > 0 ? "Разобрать заявки →" : undefined}
          href={counts.newRequests > 0 ? "/admin/bookings?status=pending" : undefined}
        />
        <RevenuePeriodPicker initialTotal={todayRevenue} />
      </div>
    </div>
  );
}
