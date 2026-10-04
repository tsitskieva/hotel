import { NextResponse } from "next/server";
import { requireSession } from "@/lib/auth/requireSession";
import { getDashboardStats, latestPendingId, recentPendingSummaries } from "@/lib/db/bookings";

/** Сколько последних заявок отдавать клиенту — источник для подсчёта «сколько новых с курсора» */
const RECENT_LIMIT = 20;

/**
 * Опрос для живого обновления админки (задача 7) — единственный эндпоинт на всю админку:
 * бейдж и заголовок вкладки, тост о новой заявке, полоса «Появились новые заявки» над списком
 * и шахматкой, живые плитки дашборда. Клиент опрашивает раз в 30 секунд, пока вкладка видима
 * (components/admin/live/AdminLiveProvider.tsx) — только чтение, ничего не пишет.
 */
export async function GET() {
  const session = await requireSession();
  if (!session) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  // roomsCount — сколько номеров в заявке (задача 11, этап 2): тост называет их число
  const recentPending = recentPendingSummaries(RECENT_LIMIT);
  const newestPendingId = latestPendingId();
  const dashboard = getDashboardStats();

  return NextResponse.json(
    {
      newRequests: dashboard.newRequests,
      newestPendingId,
      recentPending,
      dashboard: {
        arrivals: dashboard.arrivals,
        departures: dashboard.departures,
        freeUnits: dashboard.freeUnits,
        totalUnits: dashboard.totalUnits,
      },
    },
    // Ответ никогда не кешируется: ни Next, ни браузером, ни промежуточным прокси — это опрос
    // "что нового прямо сейчас", а не что-то, что можно посчитать один раз и переиспользовать.
    { headers: { "Cache-Control": "no-store" } }
  );
}
