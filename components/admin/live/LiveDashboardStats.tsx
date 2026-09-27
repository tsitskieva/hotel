"use client";

import { StatCard } from "@/components/admin/dashboard/StatCard";
import { useAdminLive } from "@/components/admin/live/AdminLiveProvider";

interface DashboardInitial {
  arrivals: number;
  departures: number;
  freeUnits: number;
  totalUnits: number;
  newRequests: number;
}

/**
 * 4 плитки дашборда, обновляющиеся сами (задача 7). Значения с сервера — как отдаёт первый
 * рендер страницы; дальше, как только приходит первый ответ опроса, берём значения оттуда.
 * Плитка «Доход» сюда не входит — у неё свой независимый механизм смены периода
 * (RevenuePeriodPicker), совмещать его с общим опросом не требовалось по задаче.
 */
export function LiveDashboardStats({ initial }: { initial: DashboardInitial }) {
  const { data } = useAdminLive();
  const stats = data?.dashboard ?? initial;
  const newRequests = data?.newRequests ?? initial.newRequests;

  return (
    <>
      <StatCard label="Заезды сегодня" value={stats.arrivals} />
      <StatCard label="Выезды сегодня" value={stats.departures} />
      <StatCard
        label="Свободно номеров"
        value={stats.freeUnits}
        hint={`из ${stats.totalUnits} · Шахматка →`}
        href="/admin/chessboard"
      />
      <StatCard
        label="Новых заявок"
        value={newRequests}
        hint={newRequests > 0 ? "Разобрать заявки →" : undefined}
        href={newRequests > 0 ? "/admin/bookings?status=pending" : undefined}
      />
    </>
  );
}
