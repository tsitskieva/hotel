"use client";

import Link from "next/link";
import { BOOKING_STATUSES, STATUS_LABELS } from "@/lib/bookingLifecycle";
import { ACTIVE_STATUS_FILTER } from "@/lib/bookingFilters";
import { useLiveFilters } from "@/components/admin/useLiveFilters";

const fieldClass =
  "w-full min-w-0 rounded-xl border border-black/10 bg-background px-3 py-2.5 text-sm outline-none focus:border-accent";
const labelClass = "text-xs font-medium opacity-60";

type FilterKey = "q" | "status" | "from" | "to";

/**
 * Живой GET-фильтр (задача 9): статус и даты применяются сразу, поиск по гостю — после паузы в
 * наборе, `useLiveFilters` меняет URL без кнопки. Форма и `name` на полях остаются, а `action` —
 * запасной путь без JavaScript: тогда обычная GET-навигация по кнопке «Найти» и Enter работает
 * как раньше.
 */
export function BookingsFilterBar({
  values: initialValues,
}: {
  values: { status: string; from: string; to: string; q: string };
}) {
  const { values, setValue, flush, registerField } = useLiveFilters<FilterKey>(initialValues, ["q"]);
  const hasFilters = Boolean(values.status || values.from || values.to || values.q);

  return (
    <form
      method="get"
      action="/admin/bookings"
      role="search"
      aria-label="Поиск и фильтр заявок и броней"
      onSubmit={(e) => {
        e.preventDefault();
        flush();
      }}
      className="bg-card rounded-2xl shadow-sm p-4 md:p-5 grid grid-cols-2 gap-3 xl:grid-cols-[minmax(12rem,1fr)_auto_auto_auto_auto] xl:items-end"
    >
      <div className="col-span-2 md:col-span-1 flex flex-col gap-1.5">
        <label htmlFor="filter-q" className={labelClass}>
          Гость
        </label>
        <input
          id="filter-q"
          name="q"
          type="search"
          ref={registerField("q")}
          value={values.q}
          onChange={(e) => setValue("q", e.target.value)}
          placeholder="Имя или телефон"
          className={fieldClass}
        />
      </div>

      <div className="col-span-2 md:col-span-1 flex flex-col gap-1.5">
        <label htmlFor="filter-status" className={labelClass}>
          Статус
        </label>
        <select
          id="filter-status"
          name="status"
          ref={registerField("status")}
          value={values.status}
          onChange={(e) => setValue("status", e.target.value)}
          className={`${fieldClass} admin-select`}
        >
          <option value="">Все</option>
          <option value={ACTIVE_STATUS_FILTER}>В работе</option>
          {BOOKING_STATUSES.map((status) => (
            <option key={status} value={status}>
              {STATUS_LABELS[status]}
            </option>
          ))}
        </select>
      </div>

      <div className="min-w-0 flex flex-col gap-1.5">
        <label htmlFor="filter-from" className={labelClass}>
          Проживание с
        </label>
        <input
          id="filter-from"
          name="from"
          type="date"
          ref={registerField("from")}
          value={values.from}
          onChange={(e) => setValue("from", e.target.value)}
          className={fieldClass}
        />
      </div>

      <div className="min-w-0 flex flex-col gap-1.5">
        <label htmlFor="filter-to" className={labelClass}>
          по
        </label>
        <input
          id="filter-to"
          name="to"
          type="date"
          ref={registerField("to")}
          value={values.to}
          onChange={(e) => setValue("to", e.target.value)}
          className={fieldClass}
        />
      </div>

      <div className="col-span-2 xl:col-span-1 flex gap-2">
        <button
          type="submit"
          className="flex-1 xl:flex-none rounded-xl bg-accent text-white px-5 py-2.5 text-sm font-medium hover:brightness-110 transition"
        >
          Найти
        </button>
        {hasFilters && (
          <Link
            href="/admin/bookings"
            className="flex-1 xl:flex-none text-center rounded-xl border border-black/10 px-4 py-2.5 text-sm hover:bg-accent-soft/60 transition"
          >
            Сбросить
          </Link>
        )}
      </div>
    </form>
  );
}
