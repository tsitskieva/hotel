"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useId } from "react";
import { fieldClass } from "@/components/admin/rooms/roomAdmin";
import { CreateServiceDialog } from "@/components/admin/services/CreateServiceDialog";
import { Chip, EmptyNote, smallButton } from "@/components/admin/services/ui";
import type { ServiceOverview } from "@/lib/servicesAdminView";
import { filtersQuery, listBadge, listReason, matchesFilters, parseFilters, statusCounts, type ListFilters, type StatusFilter, type TypeFilter } from "@/lib/servicesListView";

const STATUSES: { key: StatusFilter; label: string }[] = [
  { key: "all", label: "Все" },
  { key: "site", label: "На сайте" },
  { key: "booking", label: "В заявке" },
  { key: "hidden", label: "Скрытые" },
];

const TYPES: { key: TypeFilter; label: string }[] = [
  { key: "all", label: "Все" },
  { key: "ordinary", label: "Обычные" },
  { key: "key", label: "Ключевые" },
  { key: "expanded", label: "Расширенные" },
];

/** Ключ, под которым возврат из редактора находит последний вид списка (components/admin/services/BackToList.tsx) */
export const LIST_CONTEXT_KEY = "panorama.admin.services.list";

/** Сетка строки на широком экране: услуга | отображение на сайте (тип · состояние) | в заявке | действие */
const GRID = "lg:grid lg:grid-cols-[minmax(0,1fr)_16.5rem_4.25rem_8rem] lg:items-center lg:gap-x-3";

/**
 * «Все услуги»: каталог сущностей. Найти услугу, понять её состояние и перейти в редактор — состав
 * страницы «Услуги» и форма заявки живут на своих экранах. Поиск, быстрый фильтр состояния и тип
 * сочетаются через «и». Фильтры живут в адресе (`?q=&status=&type=`) — так «Назад» из редактора возвращает
 * тот же вид; адрес обновляется на месте, без перезагрузки данных.
 */
export function AllServicesView({ services }: { services: ServiceOverview[] }) {
  // Источник правды — адрес: «Назад» из редактора возвращает тот же вид, обновление страницы — тоже
  const searchParams = useSearchParams();
  const filters = parseFilters(Object.fromEntries(searchParams.entries()));
  const searchId = useId();
  const typeId = useId();

  function change(next: Partial<ListFilters>) {
    const merged: ListFilters = { ...filters, ...next };
    const query = filtersQuery(merged);
    try {
      // Нативный replaceState Next подхватывает: useSearchParams обновляется без запроса данных
      window.history.replaceState(null, "", `${window.location.pathname}${query}`);
      window.sessionStorage.setItem(LIST_CONTEXT_KEY, query);
    } catch {
      // адрес и память вкладки — удобство, не данные
    }
  }

  const found = services.filter((service) => matchesFilters(service, filters));
  const counts = statusCounts(services, filters);
  const filtered = filters.q.trim() !== "" || filters.status !== "all" || filters.type !== "all";

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Все услуги</h1>
          <p className="mt-1 text-sm opacity-60 max-w-3xl">Каталог услуг отеля. «На сайте» — то, что гость видит сейчас.</p>
        </div>
        <CreateServiceDialog />
      </div>

      {/* Поиск, быстрые фильтры и тип — одна компактная панель; на узкой ширине строки переносятся */}
      <div className="flex flex-wrap items-center gap-x-2 gap-y-2 rounded-xl border border-black/10 bg-card px-3 py-2">
        <label htmlFor={searchId} className="sr-only">
          Поиск по названию
        </label>
        <input
          id={searchId}
          type="search"
          value={filters.q}
          onChange={(event) => change({ q: event.target.value })}
          placeholder="Поиск по названию"
          className={`${fieldClass} w-full py-1.5 sm:w-56`}
        />
        <div role="group" aria-label="Состояние услуги" className="flex flex-wrap gap-1.5">
          {STATUSES.map((item) => (
            <button
              key={item.key}
              type="button"
              aria-pressed={filters.status === item.key}
              title={item.key === "hidden" ? "Показ на сайте выключен" : undefined}
              onClick={() => change({ status: item.key })}
              className={`min-h-8 rounded-full border px-3 text-sm transition ${
                filters.status === item.key ? "border-accent bg-accent-soft text-accent-deep font-medium" : "border-black/10 hover:bg-accent-soft/60"
              }`}
            >
              {item.label} <span className="tabular-nums opacity-60">{counts[item.key]}</span>
            </button>
          ))}
        </div>
        <div className="flex items-center gap-2">
          <label htmlFor={typeId} className="text-sm opacity-70">
            Тип:
          </label>
          <select id={typeId} value={filters.type} onChange={(event) => change({ type: event.target.value as TypeFilter })} className={`${fieldClass} admin-select w-auto py-1.5`}>
            {TYPES.map((item) => (
              <option key={item.key} value={item.key}>
                {item.label}
              </option>
            ))}
          </select>
        </div>
      </div>
      {filters.status === "hidden" && (
        <p className="-mt-2 text-xs opacity-60">Скрытые — услуги, у которых показ на сайте выключен. Среди них могут быть и те, что ещё нужно заполнить.</p>
      )}
      <p className="sr-only" aria-live="polite">
        Найдено услуг: {found.length}
      </p>

      {services.length === 0 ? (
        <EmptyNote>Услуг пока нет. Нажмите «+ Добавить услугу» — сначала она не предлагается гостям и не показывается на сайте.</EmptyNote>
      ) : found.length === 0 ? (
        <div className="rounded-xl border border-dashed border-black/15 px-4 py-6 text-center text-sm flex flex-col items-center gap-3">
          <p className="opacity-70">По этим условиям услуг нет.</p>
          {filtered && (
            <button type="button" onClick={() => change({ q: "", status: "all", type: "all" })} className={smallButton}>
              Сбросить фильтры
            </button>
          )}
        </div>
      ) : (
        <div className="bg-card rounded-2xl shadow-sm overflow-hidden">
          {/* Подписи колонок — только для глаз: у каждой ячейки есть своя подпись для чтения с экрана и на узком экране */}
          <div aria-hidden="true" className={`hidden border-b border-black/5 px-4 py-2 text-xs opacity-60 ${GRID}`}>
            <span>Услуга</span>
            <span>Отображение на сайте</span>
            <span>В заявке</span>
            <span />
          </div>
          <ul className="divide-y divide-black/5">
            {found.map((service) => (
              <li key={service.id}>
                <ServiceRow service={service} />
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

/**
 * Строка целиком — одна ссылка на редактор: Enter, фокус с клавиатуры, «открыть в новой вкладке». Внутри
 * только текст: ни кнопок, ни вторых ссылок — одна остановка Tab на услугу.
 */
function ServiceRow({ service }: { service: ServiceOverview }) {
  const badge = listBadge(service);
  const reason = listReason(service);
  const label = "text-xs opacity-60 lg:sr-only";
  return (
    <Link
      href={`/admin/services/${service.id}`}
      className={`group flex flex-col gap-1.5 px-4 py-2.5 transition hover:bg-accent-soft/50 focus-visible:bg-accent-soft/50 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent ${GRID}`}
    >
      <span className="min-w-0">
        <span className="block font-medium break-words">{service.title}</span>
        {/* Основное имя — отдельной строкой и только если оно отличается от публичного названия */}
        {service.name !== service.title && <span className="block text-xs opacity-60 break-words">{service.name}</span>}
        {reason && (
          <span className="block text-xs text-amber-900 lg:line-clamp-2" title={reason}>
            {reason}
          </span>
        )}
      </span>
      {/* Один цельный badge: цвет задаёт состояние, тип входит в текст («Ключевая · На сайте») */}
      <span className="flex items-baseline gap-2">
        <span className={label}>Отображение на сайте:</span>
        <Chip tone={badge.tone}>{badge.text}</Chip>
      </span>
      <span className="flex items-baseline gap-2">
        <span className={label}>В заявке:</span>
        {service.isActive ? (
          <Chip tone="ok">Да</Chip>
        ) : (
          <span className="text-sm opacity-50" title="Не участвует в заявке">
            —<span className="sr-only">Не участвует в заявке</span>
          </span>
        )}
      </span>
      <span className="text-sm font-medium text-accent-deep underline-offset-2 group-hover:underline lg:text-right">Редактировать →</span>
    </Link>
  );
}
