"use client";

import { useEffect, useState } from "react";
import { StatCard } from "@/components/admin/dashboard/StatCard";

type Period = "today" | "7d" | "30d" | "month";

const PERIOD_LABELS: Record<Period, string> = {
  today: "Сегодня",
  "7d": "7 дней",
  "30d": "30 дней",
  month: "С начала месяца",
};

export function RevenuePeriodPicker({ initialTotal }: { initialTotal: number }) {
  const [period, setPeriod] = useState<Period>("today");
  const [total, setTotal] = useState(initialTotal);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    let active = true;
    setLoading(true);

    fetch(`/api/admin/dashboard/revenue?period=${period}`)
      .then((res) => res.json())
      .then((data: { total: number }) => {
        if (active) setTotal(data.total);
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [period]);

  return (
    <StatCard label="Доход" value={`${total.toLocaleString("ru-RU")} ₽`} hint={loading ? "Обновляем…" : undefined}>
      <select
        value={period}
        onChange={(e) => setPeriod(e.target.value as Period)}
        className="rounded-lg border border-black/10 bg-background px-2 py-1 text-xs"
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
