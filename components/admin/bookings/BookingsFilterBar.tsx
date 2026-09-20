import Link from "next/link";
import { BOOKING_STATUSES, STATUS_LABELS } from "@/lib/bookingLifecycle";
import { ACTIVE_STATUS_FILTER } from "@/lib/bookingFilters";

const fieldClass =
  "w-full min-w-0 rounded-xl border border-black/10 bg-background px-3 py-2.5 text-sm outline-none focus:border-accent";
const labelClass = "text-xs font-medium opacity-60";

/**
 * Обычная GET-форма: фильтры живут в URL, поэтому ссылкой на отфильтрованный список можно
 * поделиться, а кнопка «назад» в браузере возвращает прежний фильтр. JavaScript не нужен.
 */
export function BookingsFilterBar({
  values,
}: {
  values: { status: string; from: string; to: string; q: string };
}) {
  const hasFilters = Boolean(values.status || values.from || values.to || values.q);

  return (
    <form
      // Поля неуправляемые (defaultValue): при переходе внутри приложения — «Сбросить», ссылка с
      // дашборда — страница не монтируется заново, и без key в полях остались бы старые значения.
      key={`${values.status}|${values.from}|${values.to}|${values.q}`}
      method="get"
      action="/admin/bookings"
      role="search"
      aria-label="Поиск и фильтр заявок и броней"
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
          defaultValue={values.q}
          placeholder="Имя или телефон"
          className={fieldClass}
        />
      </div>

      <div className="col-span-2 md:col-span-1 flex flex-col gap-1.5">
        <label htmlFor="filter-status" className={labelClass}>
          Статус
        </label>
        <select id="filter-status" name="status" defaultValue={values.status} className={fieldClass}>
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
        <input id="filter-from" name="from" type="date" defaultValue={values.from} className={fieldClass} />
      </div>

      <div className="min-w-0 flex flex-col gap-1.5">
        <label htmlFor="filter-to" className={labelClass}>
          по
        </label>
        <input id="filter-to" name="to" type="date" defaultValue={values.to} className={fieldClass} />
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
