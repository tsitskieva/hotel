"use client";

import Image from "next/image";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useId } from "react";
import { formatPrice, guestsGenitive, roomsWord } from "@/components/booking/formatting";
import { CreateCategoryDialog } from "@/components/admin/rooms/CreateCategoryDialog";
import { RoomOrderButton } from "@/components/admin/rooms/RoomOrderDialog";
import { CategoryStateBadge, categoryState, fieldClass, secondaryButton, sendJson } from "@/components/admin/rooms/roomAdmin";
import { CheckLabel } from "@/components/admin/services/reorder";
import { EmptyNote, NoticeLine, smallButton, useDiscreteAction } from "@/components/admin/services/ui";
import { ROOM_FIELD_LABELS, type RoomCategoryFieldKey } from "@/lib/roomCategoryFields";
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

/** Сетка строки на широком экране: cover | категория | цена | вместимость | номеров | состояние | продажа | действие */
const GRID = "xl:grid xl:grid-cols-[3.5rem_minmax(0,1fr)_6rem_6rem_5rem_8.5rem_7.5rem_6.5rem] xl:items-center xl:gap-x-3";

const SALE_NOTE = "Снятая с продажи категория не показывается на сайте и недоступна для новых бронирований. Существующие брони, номера, фото и цены сохраняются.";

/** Отказ записи продажи — словами владельца; состояние строк после отказа остаётся серверным (список не менялся) */
function saleErrorText(data: Record<string, unknown>): string {
  if (data.error === "required_missing") {
    const categories = Array.isArray(data.categories) ? (data.categories as { name: string | null; fields: RoomCategoryFieldKey[] }[]) : null;
    if (categories) {
      return `Ничего не изменено: вернуть в продажу нельзя — ${categories.map((c) => `«${c.name ?? "Без названия"}»: ${c.fields.map((key) => ROOM_FIELD_LABELS[key]).join(", ")}`).join("; ")}. Заполните поля в редакторе.`;
    }
    const fields = Array.isArray(data.fields) ? (data.fields as RoomCategoryFieldKey[]) : [];
    return `Ничего не изменено: чтобы вернуть в продажу, заполните ${fields.map((key) => `«${ROOM_FIELD_LABELS[key]}»`).join(", ")} в редакторе.`;
  }
  if (data.error === "draft") return "Ничего не изменено: черновик сначала публикуют в редакторе — переключатель продажи его не публикует.";
  if (data.error === "not_found") return "Категории больше нет. Список обновлён.";
  return "Не удалось сохранить. Ничего не изменилось — попробуйте ещё раз.";
}

/**
 * «Номера» → «Категории»: каталог категорий. Найти категорию, понять её состояние и перейти в редактор; порядок и
 * рекомендации настраиваются в отдельном окне. Поиск и состояние сочетаются через «и» и живут в адресе
 * (`?q=&status=`) — так «Назад» из редактора возвращает тот же вид; адрес обновляется на месте.
 *
 * «В продаже» в строке и «Вернуть в продажу» / «Снять с продажи» над списком — одно состояние `is_active`, то же, что «Состояние
 * продаж» в редакторе: оно же решает, видна ли категория гостю и принимает ли она новые заявки. Сохраняется сразу.
 * Публикацию черновика переключатель не делает (её, с закреплением адреса, выполняет редактор), поэтому массовые
 * действия относятся только к ОПУБЛИКОВАННЫМ категориям из найденных поиском и состоянием: скрытые фильтром записи не затрагиваются.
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

  const { busy, notice, run } = useDiscreteAction();
  // Область массовых действий: опубликованные из найденных. Черновики и скрытые фильтром в неё не входят
  const scope = found.filter((item) => item.status === "published");
  const scopeOnSale = scope.filter((item) => item.isActive);
  const scopeOff = scope.length - scopeOnSale.length;
  const scopeText = filtered
    ? `Действие относится только к найденным по текущему поиску и состоянию: опубликованных категорий ${scope.length} (в продаже ${scopeOnSale.length}, снято ${scopeOff}). Скрытые фильтром и черновики не затрагиваются.`
    : `Действует на все опубликованные категории (${scope.length}); черновики не затрагиваются.`;

  function setSale(targets: CategoryListItem[], isActive: boolean, ok: string) {
    return run({
      send: () => sendJson("/api/admin/rooms/sale", "POST", { ids: targets.map((item) => item.id), isActive }),
      ok,
      error: saleErrorText,
    });
  }

  function toggle(item: CategoryListItem, isActive: boolean) {
    const name = item.name ?? "Без названия";
    void setSale([item], isActive, isActive ? `«${name}» возвращена в продажу и показывается на сайте.` : `«${name}» снята с продажи: с сайта убрана, новые заявки не принимаются. Данные и брони сохранены.`);
  }

  function restoreAll() {
    void setSale(scope, true, `Возвращено в продажу: ${scopeOff}.`);
  }

  function withdrawAll() {
    const names = scopeOnSale.length <= 3 ? ` («${scopeOnSale.map((item) => item.name ?? "Без названия").join("», «")}»)` : "";
    const area = filtered ? "найденные по текущему поиску и состоянию" : "все опубликованные";
    if (!window.confirm(`Снять с продажи ${area} категории в продаже: ${scopeOnSale.length}${names}? Они пропадут с сайта и станут недоступны для новых бронирований. Существующие брони, номера, фото и цены сохранятся; вернуть в продажу можно в любой момент.`)) return;
    void setSale(scope, false, `Снято с продажи: ${scopeOnSale.length}.`);
  }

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

      {scope.length > 0 && (
        <div className="flex flex-col gap-2 rounded-xl border border-black/10 bg-card px-3 py-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" disabled={busy || scopeOff === 0} onClick={restoreAll} className={secondaryButton}>
              Вернуть в продажу
            </button>
            <button type="button" disabled={busy || scopeOnSale.length === 0} onClick={withdrawAll} className={secondaryButton}>
              Снять с продажи
            </button>
            <span className="text-xs opacity-60">{scopeText}</span>
          </div>
          <p className="text-xs opacity-60">{SALE_NOTE}</p>
          <NoticeLine notice={notice} />
        </div>
      )}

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
            <span>Продажа</span>
            <span />
          </div>
          <ul className="divide-y divide-black/5">
            {found.map((item) => (
              <CategoryRow key={item.id} item={item} busy={busy} onToggle={(isActive) => toggle(item, isActive)} />
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

/**
 * Строка — одна ссылка на редактор (название, растянутая на всю строку) и отдельный переключатель продажи поверх неё: вложенных
 * интерактивных элементов нет, Tab — название, затем переключатель. Остальное — текст.
 */
function CategoryRow({ item, busy, onToggle }: { item: CategoryListItem; busy: boolean; onToggle: (isActive: boolean) => void }) {
  const name = item.name ?? "Без названия";
  const label = "text-xs opacity-60 xl:sr-only";
  const missing = (text: string) => (
    <span className="text-sm opacity-50" title={text}>
      —<span className="sr-only">{text}</span>
    </span>
  );
  const published = item.status === "published";
  const boxId = `room-sale-${item.id}`;
  return (
    <li className={`group relative flex flex-col gap-2 px-4 py-2.5 transition hover:bg-accent-soft/50 ${GRID}`}>
      <span className="hidden xl:block">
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
          <span className="relative block aspect-[4/3] w-12 shrink-0 overflow-hidden rounded-lg bg-black/5 xl:hidden">
            <Image src={item.cover} alt="" fill sizes="48px" unoptimized={item.cover.endsWith(".svg")} className="object-cover" />
          </span>
        )}
        <Link
          href={`/admin/rooms/${item.id}`}
          className="block break-words font-medium after:absolute after:inset-0 after:content-[''] focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-accent"
        >
          {name}
          <span className="sr-only"> — редактировать</span>
        </Link>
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
      <span className="relative z-10 flex items-center">
        {published ? (
          <label htmlFor={boxId} className={`inline-flex min-h-9 items-center gap-2 rounded-lg px-2 ${busy ? "opacity-60" : "cursor-pointer hover:bg-accent-soft/60"}`}>
            <input id={boxId} type="checkbox" checked={item.isActive} disabled={busy} onChange={(event) => onToggle(event.target.checked)} className="h-5 w-5 accent-[var(--accent)]" />
            <CheckLabel>
              В продаже<span className="sr-only"> «{name}»</span>
            </CheckLabel>
          </label>
        ) : (
          <span className="px-2 text-xs opacity-60" title="Черновик не продаётся, пока его не опубликовали в редакторе">
            Не опубликована<span className="sr-only">: сначала публикация в редакторе</span>
          </span>
        )}
      </span>
      <span aria-hidden className="text-sm font-medium text-accent-deep underline-offset-2 group-hover:underline xl:text-right">
        Редактировать →
      </span>
    </li>
  );
}
