"use client";

import { useRouter } from "next/navigation";
import { useAdminLive } from "@/components/admin/live/AdminLiveProvider";

/**
 * Полоса «Появились новые заявки» над списком заявок и над шахматкой (задача 7). Список и
 * шахматка сами не перестраиваются — администратор может быть в середине работы с фильтрами
 * или с ячейкой сетки.
 */
export function NewBookingsBar({
  baselineId,
}: {
  /** Максимальный id заявки, ждущей ответа, на момент серверного рендера этой страницы */
  baselineId: number;
}) {
  const { data } = useAdminLive();
  const router = useRouter();

  const hasNews = (data?.recentPending ?? []).some((b) => b.id > baselineId);
  if (!hasNews) return null;

  return (
    <p role="status" className="rounded-2xl bg-accent-soft/60 border border-accent/20 px-4 py-3 text-sm flex flex-wrap items-center gap-3 justify-between">
      <span>Появились новые заявки</span>
      <button
        type="button"
        onClick={() => router.refresh()}
        className="rounded-xl bg-accent text-white px-4 py-1.5 text-sm font-medium hover:brightness-110 transition"
      >
        Обновить список
      </button>
    </p>
  );
}
