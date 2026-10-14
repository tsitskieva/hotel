"use client";

import Image from "next/image";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useId } from "react";
import { formatPrice, guestsGenitive, roomsWord } from "@/components/booking/formatting";
import { CreateCategoryDialog } from "@/components/admin/rooms/CreateCategoryDialog";
import { RoomOrderButton } from "@/components/admin/rooms/RoomOrderDialog";
import { CategoryStateBadge, categoryState, fieldClass } from "@/components/admin/rooms/roomAdmin";
import { EmptyNote, smallButton } from "@/components/admin/services/ui";
import {
  filtersQuery,
  matchesFilters,
  parseFilters,
  statusCounts,
  type CategoryListItem,
  type ListFilters,
  type StatusFilter,
} from "@/lib/roomsListView";

export type { CategoryListItem };

const STATUSES: { key: StatusFilter; label: string }[] = [
  { key: "all", label: "Все" },
  { key: "on_sale", label: "В продаже" },
  { key: "off_sale", label: "Снята с продажи" },
  { key: "draft", label: "Черновики" },
];

/** Сетка строки на широком экране: cover | категория | цена | вместимость | номеров | состояние | действие */
const GRID = "lg:grid lg:grid-cols-[3.5rem_minmax(0,1fr)_8rem_7rem_6rem_10.5rem_8rem] lg:items-center lg:gap-x-3";

/**
 * «Номера» → «Категории»: каталог категорий. Найти категорию, понять её состояние и перейти в редактор; порядок и
 * рекомендации настраиваются в отдельном окне. Поиск и состояние сочетаются через «и» и живут в адресе
 * (`?q=&status=`) — так «Назад» из редактора возвращает тот же вид; адрес обновляется на месте.
 */
export function RoomCategoryList({
  categories,
  recommended,
  homeIds,
}: {
  categories: CategoryListItem[];
  /** Опубликованные — в том порядке, в каком их читает `recommendedOrder` */
  recommended: CategoryListItem[];
  /** Категории, которые главная сейчас показывает (тот же читатель и порядок): подсказка в окне порядка */
  homeIds: string[];
}) {
  const searchParams = useSearchParams();
  const filters = parseFilters(Object.fromEntries(searchParams.entries()));
  const searchId = useId();

  function change(next: Partial<ListFilters>) {
    const query = filtersQuery({ ...filters, ...next });
    try {
      // Нативный replaceState Next подхватывает: useSearchParams обновляется без запроса данных
      window.history.replaceState(null, "", `${window.location.pathname}${query}`);
    } catch {
      // адрес — удобство, не данные
    }
  }

  const found = categories.filter((item) => matchesFilters(item, filters));
  const counts = statusCounts(categories, filters);
  const filtered = filters.q.trim() !== "" || filters.status !== "all";

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-2xl font-semibold">Категории номеров</h2>
          <p className="mt-1 text-sm opacity-60">Категории, цены и состояние продаж</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {categories.length > 1 && <RoomOrderButton categories={categories} recommended={recommended} homeIds={homeIds} />}
          <CreateCategoryDialog />
        </div>
      </div>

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
        <div role="group" aria-label="Состояние категории" className="flex flex-wrap gap-1.5">
          {STATUSES.map((item) => (
            <button
              key={item.key}
              type="button"
              aria-pressed={filters.status === item.key}
              onClick={() => change({ status: item.key })}
              className={`min-h-8 rounded-full border px-3 text-sm transition ${
                filters.status === item.key ? "border-accent bg-accent-soft text-accent-deep font-medium" : "border-black/10 hover:bg-accent-soft/60"
              }`}
            >
              {item.label} <span className="tabular-nums opacity-60">{counts[item.key]}</span>
            </button>
          ))}
        </div>
      </div>
      <p className="sr-only" aria-live="polite">
        Найдено категорий: {found.length}
      </p>

      {categories.length === 0 ? (
        <EmptyNote>Категорий пока нет. Нажмите «Добавить категорию» — сначала она сохранится скрытым черновиком.</EmptyNote>
      ) : found.length === 0 ? (
        <div className="flex flex-col items-center gap-3 rounded-xl border border-dashed border-black/15 px-4 py-6 text-center text-sm">
          <p className="opacity-70">По этим условиям категорий нет.</p>
          {filtered && (
            <button type="button" onClick={() => change({ q: "", status: "all" })} className={smallButton}>
              Сбросить фильтры
            </button>
          )}
        </div>
      ) : (
        <div className="overflow-hidden rounded-2xl bg-card shadow-sm">
          {/* Подписи колонок — только для глаз: у каждой ячейки своя подпись для чтения с экрана и на узком экране */}
          <div aria-hidden="true" className={`hidden border-b border-black/5 px-4 py-2 text-xs opacity-60 ${GRID}`}>
            <span />
            <span>Категория</span>
            <span>Цена за ночь</span>
            <span>Вместимость</span>
            <span>Номеров</span>
            <span>Состояние</span>
            <span />
          </div>
          <ul className="divide-y divide-black/5">
            {found.map((item) => (
              <li key={item.id}>
                <CategoryRow item={item} />
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

/**
 * Строка целиком — одна ссылка на редактор: Enter, фокус с клавиатуры, «открыть в новой вкладке». Внутри только
 * текст: ни кнопок, ни вторых ссылок — одна остановка Tab на категорию.
 */
function CategoryRow({ item }: { item: CategoryListItem }) {
  const name = item.name ?? "Без названия";
  const label = "text-xs opacity-60 lg:sr-only";
  const missing = (text: string) => (
    <span className="text-sm opacity-50" title={text}>
      —<span className="sr-only">{text}</span>
    </span>
  );
  return (
    <Link
      href={`/admin/rooms/${item.id}`}
      className={`group flex flex-col gap-2 px-4 py-2.5 transition hover:bg-accent-soft/50 focus-visible:bg-accent-soft/50 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent ${GRID}`}
    >
      <span className="hidden lg:block">
        {item.cover ? (
          <span className="relative block aspect-[4/3] w-14 overflow-hidden rounded-lg bg-black/5">
            <Image src={item.cover} alt="" fill sizes="56px" unoptimized={item.cover.endsWith(".svg")} className="object-cover" />
          </span>
        ) : (
          <span aria-hidden className="block aspect-[4/3] w-14 rounded-lg bg-black/5" />
        )}
      </span>
      <span className="flex min-w-0 items-center gap-3">
        {item.cover && (
          <span className="relative block aspect-[4/3] w-12 shrink-0 overflow-hidden rounded-lg bg-black/5 lg:hidden">
            <Image src={item.cover} alt="" fill sizes="48px" unoptimized={item.cover.endsWith(".svg")} className="object-cover" />
          </span>
        )}
        <span className="block break-words font-medium">{name}</span>
      </span>
      <span className="flex items-baseline gap-2">
        <span className={label}>Цена за ночь:</span>
        {item.pricePerNight !== null ? <span className="text-sm">{formatPrice(item.pricePerNight)}</span> : missing("цена не указана")}
      </span>
      <span className="flex items-baseline gap-2">
        <span className={label}>Вместимость:</span>
        {item.capacity !== null ? <span className="text-sm">до {item.capacity} {guestsGenitive(item.capacity)}</span> : missing("вместимость не указана")}
      </span>
      <span className="flex items-baseline gap-2">
        <span className={label}>Номеров:</span>
        {item.unitsCount !== null ? <span className="text-sm">{item.unitsCount} {roomsWord(item.unitsCount)}</span> : missing("число номеров не указано")}
      </span>
      <span className="flex flex-wrap items-center gap-1.5">
        <span className={label}>Состояние:</span>
        <CategoryStateBadge state={categoryState(item)} />
      </span>
      <span className="text-sm font-medium text-accent-deep underline-offset-2 group-hover:underline lg:text-right">Редактировать →</span>
    </Link>
  );
}
