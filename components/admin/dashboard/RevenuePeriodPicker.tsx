"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { StatCard } from "@/components/admin/dashboard/StatCard";

type Period = "today" | "7d" | "30d" | "month";

const PERIOD_LABELS: Record<Period, string> = {
  today: "Сегодня",
  "7d": "7 дней",
  "30d": "30 дней",
  month: "С начала месяца",
};

export function RevenuePeriodPicker({ initialTotal }: { initialTotal: number }) {
  const router = useRouter();
  // Доход за «сегодня» уже посчитан сервером — запрос уходит только при смене периода.
  const [period, setPeriod] = useState<Period>("today");
  const [total, setTotal] = useState(initialTotal);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  // Номер последнего запроса: ответ на устаревший выбор периода не перезаписывает свежий.
  const latestRequest = useRef(0);
  // Период, к которому относится показанная сумма — к нему откатывается подпись при ошибке.
  const shownPeriod = useRef<Period>("today");

  async function handlePeriodChange(next: Period) {
    const requestId = ++latestRequest.current;
    setPeriod(next);
    setLoading(true);
    setFailed(false);

    try {
      const res = await fetch(`/api/admin/dashboard/revenue?period=${next}`);
      if (res.status === 401) {
        // Сессия истекла — повтор не поможет, нужен вход.
        router.push("/admin/login");
        return;
      }
      if (!res.ok) throw new Error(`revenue ${res.status}`);
      const data = (await res.json()) as { total: number };
      if (requestId === latestRequest.current) {
        setTotal(data.total);
        shownPeriod.current = next;
      }
    } catch {
      // Сумма осталась от прежнего периода — возвращаем и подпись, чтобы они не разошлись.
      if (requestId === latestRequest.current) {
        setPeriod(shownPeriod.current);
        setFailed(true);
      }
    } finally {
      if (requestId === latestRequest.current) setLoading(false);
    }
  }

  const hint = loading ? "Обновляем…" : failed ? "Не удалось обновить — попробуйте ещё раз" : undefined;

  return (
    <StatCard label="Доход" value={`${total.toLocaleString("ru-RU")} ₽`} hint={hint}>
      <select
        value={period}
        onChange={(e) => handlePeriodChange(e.target.value as Period)}
        aria-label="Период дохода"
        className="admin-select admin-select-compact rounded-lg border border-black/10 bg-background px-2 py-1 text-xs"
      >
        {Object.entries(PERIOD_LABELS).map(([value, label]) => (
          <option key={value} value={value}>
            {label}
          </option>
        ))}
      </select>
    </StatCard>
  );
}
