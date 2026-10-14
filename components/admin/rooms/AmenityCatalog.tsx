"use client";

import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState, useTransition } from "react";
import { AmenityDialog, AmenityUsageList, amenityErrorText, type AmenityDialogResult, type AmenityDialogState } from "@/components/admin/rooms/AmenityDialog";
import { dangerButton, fieldClass, primaryButton, secondaryButton, sendJson } from "@/components/admin/rooms/roomAdmin";
import { DragHandle, RowMenu, useDragReorder, type MenuItem } from "@/components/admin/services/reorder";
import { roomAmenityIcons } from "@/components/rooms/RoomIcons";
import { MoveButtons, NETWORK_ERROR, NoticeLine, smallButton, type Notice } from "@/components/admin/services/ui";
import {
  NO_FILTERS,
  amenitiesCount,
  categoriesCount,
  groupViews,
  hasActiveFilters,
  hidesRowsInGroup,
  inUseReason,
  isGroupOpen,
  matchesFilters,
  usageCounts,
  type CatalogFilters,
  type GroupFilter,
  type GroupView,
  type UsageFilter,
} from "@/lib/amenityCatalogView";
import type { AmenityUsage, CatalogAmenity } from "@/lib/db/amenities";
import { moveBy } from "@/lib/reorderList";
import { ROOM_AMENITY_GROUPS, roomAmenityGroupTitle, type RoomAmenityGroupKey } from "@/lib/roomAmenityGroups";

const USAGE_FILTERS: { key: UsageFilter; label: string }[] = [
  { key: "all", label: "Все" },
  { key: "used", label: "Используются" },
  { key: "unused", label: "Не используются" },
];

const FIRST_GROUP = ROOM_AMENITY_GROUPS[0]!.key;

/** Фокус на первый из существующих и доступных элементов; false — ни одного не нашлось */
function focusFirst(ids: string[]): boolean {
  for (const id of ids) {
    const element = document.getElementById(id);
    if (element && !(element as HTMLButtonElement).disabled && element.getAttribute("aria-disabled") !== "true") {
      element.focus();
      return true;
    }
  }
  return false;
}

/** Фокус после следующей отрисовки (окно уже ушло из top layer, меню закрылось) */
function focusSoon(ids: string[]) {
  requestAnimationFrame(() => focusFirst(ids));
}

/** Иконка группы — та же, что у группы на странице номера (components/rooms/RoomIcons.tsx) */
function GroupIcon({ group }: { group: RoomAmenityGroupKey }) {
  const Icon = roomAmenityIcons[group];
  return <Icon aria-hidden="true" className="h-5 w-5 shrink-0 text-accent-deep" />;
}

function Chevron({ open, small }: { open: boolean; small?: boolean }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={`${small ? "h-3.5 w-3.5" : "h-4 w-4"} shrink-0 transition-transform ${open ? "rotate-180" : ""}`}
    >
      <path d="m5 8 5 5 5-5" />
    </svg>
  );
}

/**
 * Справочник удобств номеров (задача 20, этап 7; экран перестроен в частичном этапе C9, 14 октября):
 * компактные группы-аккордеоны, поиск и фильтры, одно окно на создание и правку, меню строки,
 * перестановка внутри группы. Модель не менялась: название и группа общие для всех категорий,
 * порядок — порядок справочника и порядок по умолчанию (у категории, где выбор сохранён редактором,
 * свой порядок), удалить можно только удобство, не выбранное ни в одной категории — сервер
 * перепроверяет это при удалении (lib/db/amenities.ts, deleteAmenity). Правила фильтров и слова —
 * lib/amenityCatalogView.ts. Запись одна за раз: пока идёт запрос или обновление списка, остальные
 * действия недоступны.
 */
export function AmenityCatalog({ amenities }: { amenities: CatalogAmenity[] }) {
  const router = useRouter();
  const [items, setItems] = useState(amenities);
  const [synced, setSynced] = useState(amenities);
  const [filters, setFilters] = useState<CatalogFilters>(NO_FILTERS);
  // Ручное раскрытие (первая группа — сразу) и переключения поверх раскрытия при поиске/фильтрах
  const [manual, setManual] = useState<ReadonlySet<RoomAmenityGroupKey>>(new Set([FIRST_GROUP]));
  const [overrides, setOverrides] = useState<Partial<Record<RoomAmenityGroupKey, boolean>>>({});
  const [dialog, setDialog] = useState<{ state: AmenityDialogState; returnId: string } | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [rowError, setRowError] = useState<{ id: number; text: string; categories?: AmenityUsage[] } | null>(null);
  const [deleting, setDeleting] = useState<number | null>(null);
  const [usageOpen, setUsageOpen] = useState<ReadonlySet<number>>(new Set());
  const [busy, setBusy] = useState(false);
  const [refreshing, startRefresh] = useTransition();
  const sending = useRef(false);
  const pendingFocus = useRef<string[] | null>(null);
  const searchId = useId();
  const groupFilterId = useId();
  const locked = busy || refreshing;

  // Сервер прислал новый список (после router.refresh) — показываем его
  if (synced !== amenities) {
    setSynced(amenities);
    setItems(amenities);
  }

  // Фокус после записи: пока идут запрос и обновление списка, кнопки выключены и фокус держать нечему —
  // возвращаем его, когда список снова доступен (один раз)
  useEffect(() => {
    const ids = pendingFocus.current;
    if (!ids || locked) return;
    pendingFocus.current = null;
    focusFirst(ids);
  }, [locked, amenities]);

  /** Только для действий, после которых запрос или обновление списка точно снимут блокировку */
  function focusWhenUnlocked(ids: string[]) {
    pendingFocus.current = ids;
  }

  function refresh() {
    startRefresh(() => router.refresh());
  }

  function changeFilters(patch: Partial<CatalogFilters>) {
    setFilters((current) => ({ ...current, ...patch }));
    setOverrides({});
  }

  function resetFilters() {
    setFilters(NO_FILTERS);
    setOverrides({});
  }

  function toggleGroup(key: RoomAmenityGroupKey) {
    if (hasActiveFilters(filters)) {
      setOverrides((current) => ({ ...current, [key]: !(current[key] ?? true) }));
      return;
    }
    setManual((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  function expandGroup(key: RoomAmenityGroupKey) {
    setManual((current) => new Set(current).add(key));
    setOverrides((current) => ({ ...current, [key]: true }));
  }

  // ── Окно создания и правки ────────────────────────────────────────────────────────────────

  function openCreate(group: RoomAmenityGroupKey, returnId: string) {
    if (locked) return;
    setNotice(null);
    setDialog({ state: { mode: "create", group }, returnId });
  }

  function openEdit(amenity: CatalogAmenity, focus: "name" | "group", returnId: string) {
    if (locked) return;
    setNotice(null);
    setRowError(null);
    setDeleting(null);
    setDialog({ state: { mode: "edit", amenity, focus }, returnId });
  }

  /** Закрыть окно; `afterWrite` — после записи фокус вернётся, когда список обновится, иначе сразу */
  function closeDialog(afterWrite?: string[]) {
    const returnId = dialog?.returnId;
    setDialog(null);
    if (afterWrite) focusWhenUnlocked(afterWrite);
    else if (returnId) focusSoon([returnId]);
  }

  function dialogDone(result: AmenityDialogResult) {
    const { amenity } = result;
    const returnId = dialog?.returnId;
    const title = roomAmenityGroupTitle(amenity.group);
    const existing = items.find((item) => item.id === amenity.id);
    const hidden = !matchesFilters({ name: amenity.name, group: amenity.group, categories: existing?.categories ?? [] }, filters);
    let text: string;
    if (result.kind === "created") text = `«${amenity.name}» добавлено в группу «${title}».`;
    else if (result.before.group !== amenity.group) text = `«${amenity.name}» перенесено в группу «${title}» — в конец списка.`;
    else text = `Сохранено: «${amenity.name}».`;
    if (hidden) text += " Сейчас оно скрыто поиском или фильтрами — сбросьте их, чтобы его увидеть.";
    setNotice({ kind: "ok", text });
    // Новое и перенесённое удобство должно оказаться на виду в своей группе
    if (result.kind === "created" || result.before.group !== amenity.group) expandGroup(amenity.group);
    closeDialog(result.kind === "created" ? [...(returnId ? [returnId] : []), "amenity-add"] : [`amenity-${amenity.id}-name`, ...(returnId ? [returnId] : []), "amenity-add"]);
    refresh();
  }

  // ── Перестановка ──────────────────────────────────────────────────────────────────────────

  async function reorder(group: RoomAmenityGroupKey, ids: string[], keepFocus: string[] = []) {
    if (sending.current || refreshing) return;
    sending.current = true;
    setBusy(true);
    setNotice(null);
    const active = document.activeElement instanceof HTMLElement ? document.activeElement.id : "";
    const numeric = ids.map(Number);
    const previous = items;
    const inGroup = new Map(items.filter((item) => item.group === group).map((item) => [item.id, item]));
    const arranged = numeric.map((id) => inGroup.get(id)).filter((item): item is CatalogAmenity => item !== undefined);
    let k = 0;
    // Группа переставляется на тех же местах общего списка: остальные группы не затрагиваются
    setItems(items.map((item) => (item.group === group ? (arranged[k++] ?? item) : item)));
    const focusIds = [active, ...keepFocus].filter(Boolean);
    focusWhenUnlocked(focusIds);
    try {
      const res = await sendJson("/api/admin/room-amenities/order", "PUT", { group, ids: numeric });
      if (!res) return;
      if (res.status !== 200) {
        setItems(previous);
        setNotice({ kind: "error", text: amenityErrorText(res.data) });
        if (res.data.error === "stale") refresh();
        return;
      }
      setNotice({ kind: "ok", text: `Порядок в группе «${roomAmenityGroupTitle(group)}» сохранён.` });
      refresh();
    } catch {
      setItems(previous);
      setNotice({ kind: "error", text: NETWORK_ERROR });
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }

  // ── Удаление ──────────────────────────────────────────────────────────────────────────────

  async function remove(amenity: CatalogAmenity, focusAfter: string[]) {
    if (sending.current || refreshing) return;
    sending.current = true;
    setBusy(true);
    setNotice(null);
    setRowError(null);
    try {
      const res = await sendJson(`/api/admin/room-amenities/${amenity.id}`, "DELETE");
      if (!res) return;
      setDeleting(null);
      if (res.status === 200) {
        setNotice({ kind: "ok", text: `«${amenity.name}» удалено из справочника.` });
        focusWhenUnlocked(focusAfter);
        refresh();
        return;
      }
      // Выбрали в категории, пока список был открыт: сервер не удалил, связи не тронул
      const categories = Array.isArray(res.data.categories) ? (res.data.categories as AmenityUsage[]) : undefined;
      if (res.data.error === "in_use") setRowError({ id: amenity.id, text: amenityErrorText(res.data), categories });
      else setNotice({ kind: "error", text: amenityErrorText(res.data) });
      focusWhenUnlocked([`amenity-${amenity.id}-menu`, ...focusAfter]);
      if (res.data.error === "in_use" || res.data.error === "not_found") refresh();
    } catch {
      setDeleting(null);
      setNotice({ kind: "error", text: NETWORK_ERROR });
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }

  // ── Показ ─────────────────────────────────────────────────────────────────────────────────

  const views = groupViews(items, filters);
  const counts = usageCounts(items, filters);
  const filtered = hasActiveFilters(filters);
  const reorderBlocked = hidesRowsInGroup(filters);
  const foundTotal = views.reduce((sum, view) => sum + view.found.length, 0);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold">Удобства номеров</h2>
          <p className="mt-1 text-sm opacity-60 max-w-3xl">Общий справочник характеристик, которые можно выбирать в категориях номеров.</p>
        </div>
        <button id="amenity-add" type="button" onClick={() => openCreate(filters.group === "all" ? FIRST_GROUP : filters.group, "amenity-add")} disabled={locked} className={primaryButton}>
          + Добавить удобство
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-x-2 gap-y-2 rounded-xl border border-black/10 bg-card px-3 py-2">
        <label htmlFor={searchId} className="sr-only">
          Поиск по названию
        </label>
        <input
          id={searchId}
          type="search"
          value={filters.q}
          onChange={(event) => changeFilters({ q: event.target.value })}
          placeholder="Поиск по названию"
          className={`${fieldClass} w-full py-1.5 sm:w-56`}
        />
        <label htmlFor={groupFilterId} className="sr-only">
          Группа
        </label>
        <select
          id={groupFilterId}
          value={filters.group}
          onChange={(event) => changeFilters({ group: event.target.value as GroupFilter })}
          className={`${fieldClass} admin-select w-full py-1.5 sm:w-auto`}
        >
          <option value="all">Все группы</option>
          {ROOM_AMENITY_GROUPS.map((group) => (
            <option key={group.key} value={group.key}>
              {group.title}
            </option>
          ))}
        </select>
        <div role="group" aria-label="Использование в категориях" className="flex flex-wrap gap-1.5">
          {USAGE_FILTERS.map((item) => (
            <button
              key={item.key}
              type="button"
              aria-pressed={filters.usage === item.key}
              onClick={() => changeFilters({ usage: item.key })}
              className={`min-h-8 rounded-full border px-3 text-sm transition ${
                filters.usage === item.key ? "border-accent bg-accent-soft text-accent-deep font-medium" : "border-black/10 hover:bg-accent-soft/60"
              }`}
            >
              {item.label} <span className="tabular-nums opacity-60">{counts[item.key]}</span>
            </button>
          ))}
        </div>
        {filtered && (
          <button type="button" onClick={resetFilters} className="min-h-8 rounded-lg px-2 text-sm underline underline-offset-2 hover:no-underline">
            Сбросить
          </button>
        )}
      </div>
      <p className="sr-only" aria-live="polite">
        {filtered ? `Найдено удобств: ${foundTotal}` : ""}
      </p>
      <NoticeLine notice={notice} />
      <p className="-mt-2 text-xs opacity-60">
        {reorderBlocked
          ? "Поиск и фильтр использования скрывают часть строк, поэтому порядок не меняется. Сбросьте их, чтобы переставлять удобства."
          : "Порядок здесь используется по умолчанию. В конкретной категории номера его можно настроить отдельно."}
      </p>

      {views.length === 0 ? (
        <div className="rounded-xl border border-dashed border-black/15 px-4 py-6 text-center text-sm flex flex-col items-center gap-3">
          <p className="opacity-70">По этим условиям удобств нет.</p>
          <button type="button" onClick={resetFilters} className={smallButton}>
            Сбросить условия
          </button>
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          {views.map((view) => (
            <GroupSection
              key={view.key}
              view={view}
              open={isGroupOpen(view.key, filters, manual, overrides)}
              countText={reorderBlocked ? `найдено ${view.found.length} из ${view.all.length}` : amenitiesCount(view.all.length)}
              reorderBlocked={reorderBlocked}
              locked={locked}
              deleting={deleting}
              rowError={rowError}
              usageOpen={usageOpen}
              onToggle={() => toggleGroup(view.key)}
              onAdd={(returnId) => openCreate(view.key, returnId)}
              onEdit={openEdit}
              onReorder={(ids, keepFocus) => reorder(view.key, ids, keepFocus)}
              onAskDelete={(id) => {
                if (locked) return;
                setRowError(null);
                setNotice(null);
                setDeleting(id);
              }}
              onCancelDelete={(id) => {
                setDeleting(null);
                focusSoon([`amenity-${id}-menu`]);
              }}
              onDelete={remove}
              onToggleUsage={(id) =>
                setUsageOpen((current) => {
                  const next = new Set(current);
                  if (next.has(id)) next.delete(id);
                  else next.add(id);
                  return next;
                })
              }
            />
          ))}
        </div>
      )}

      {dialog && (
        <AmenityDialog
          state={dialog.state}
          onClose={() => closeDialog()}
          onDone={dialogDone}
          onStale={refresh}
        />
      )}
    </div>
  );
}

function GroupSection({
  view,
  open,
  countText,
  reorderBlocked,
  locked,
  deleting,
  rowError,
  usageOpen,
  onToggle,
  onAdd,
  onEdit,
  onReorder,
  onAskDelete,
  onCancelDelete,
  onDelete,
  onToggleUsage,
}: {
  view: GroupView<CatalogAmenity>;
  open: boolean;
  countText: string;
  reorderBlocked: boolean;
  locked: boolean;
  deleting: number | null;
  rowError: { id: number; text: string; categories?: AmenityUsage[] } | null;
  usageOpen: ReadonlySet<number>;
  onToggle: () => void;
  onAdd: (returnId: string) => void;
  onEdit: (amenity: CatalogAmenity, focus: "name" | "group", returnId: string) => void;
  onReorder: (ids: string[], keepFocus?: string[]) => void;
  onAskDelete: (id: number) => void;
  onCancelDelete: (id: number) => void;
  onDelete: (amenity: CatalogAmenity, focusAfter: string[]) => void;
  onToggleUsage: (id: number) => void;
}) {
  const headingId = `amenity-group-${view.key}`;
  const toggleId = `${headingId}-toggle`;
  const panelId = `${headingId}-panel`;
  const addId = `${headingId}-add`;
  // Порядок меняют только на полном списке группы: при поиске и фильтре использования часть строк скрыта
  const reorderOff = locked || reorderBlocked;
  const ids = view.all.map((item) => String(item.id));
  const drag = useDragReorder({ listId: view.key, ids, disabled: reorderOff, onReorder: (next) => onReorder(next) });

  function move(index: number, delta: -1 | 1) {
    const next = moveBy(ids, index, delta);
    if (!next) return;
    const id = ids[index]!;
    onReorder(next, [`amenity-${id}-${delta === -1 ? "up" : "down"}`, `amenity-${id}-${delta === -1 ? "down" : "up"}`]);
  }

  return (
    <section className="rounded-2xl bg-card shadow-sm" aria-labelledby={headingId}>
      <h3 id={headingId} className="text-lg font-semibold tracking-tight">
        <button
          id={toggleId}
          type="button"
          aria-expanded={open}
          aria-controls={open ? panelId : undefined}
          onClick={onToggle}
          className="flex w-full items-center gap-3 rounded-2xl px-4 py-3 text-left transition hover:bg-accent-soft/40"
        >
          <GroupIcon group={view.key} />
          <span>{view.title}</span>
          <span className="text-sm font-normal opacity-60">{countText}</span>
          <span className="ml-auto">
            <Chevron open={open} />
          </span>
        </button>
      </h3>
      {open && (
        <div id={panelId} className="border-t border-black/5">
          {view.found.length === 0 ? (
            <p className="px-4 py-3 text-sm opacity-60">В этой группе пока нет удобств.</p>
          ) : (
            <ol className="divide-y divide-black/5">
              {view.found.map((item) => {
                const index = ids.indexOf(String(item.id));
                return (
                  <AmenityRow
                    key={item.id}
                    amenity={item}
                    index={index}
                    count={ids.length}
                    reorderOff={reorderOff}
                    locked={locked}
                    drag={drag}
                    confirmingDelete={deleting === item.id}
                    error={rowError?.id === item.id ? rowError : null}
                    usageOpen={usageOpen.has(item.id)}
                    onMove={(delta) => move(index, delta)}
                    onEdit={onEdit}
                    onAskDelete={() => onAskDelete(item.id)}
                    onCancelDelete={() => onCancelDelete(item.id)}
                    onDelete={() => {
                      // После удаления фокус — на соседнюю строку, а если её нет — на заголовок группы
                      const at = view.found.findIndex((x) => x.id === item.id);
                      const neighbours = [view.found[at + 1], view.found[at - 1]].filter((x): x is CatalogAmenity => x !== undefined);
                      onDelete(item, [...neighbours.map((x) => `amenity-${x.id}-name`), toggleId]);
                    }}
                    onToggleUsage={() => onToggleUsage(item.id)}
                  />
                );
              })}
            </ol>
          )}
          <div className="border-t border-black/5 px-3 py-2">
            <button id={addId} type="button" onClick={() => onAdd(addId)} disabled={locked} className="min-h-8 rounded-lg px-2 text-sm text-accent-deep underline-offset-2 hover:underline disabled:opacity-50">
              + Добавить удобство в группу
            </button>
          </div>
        </div>
      )}
    </section>
  );
}

function AmenityRow({
  amenity,
  index,
  count,
  reorderOff,
  locked,
  drag,
  confirmingDelete,
  error,
  usageOpen,
  onMove,
  onEdit,
  onAskDelete,
  onCancelDelete,
  onDelete,
  onToggleUsage,
}: {
  amenity: CatalogAmenity;
  index: number;
  count: number;
  reorderOff: boolean;
  locked: boolean;
  drag: ReturnType<typeof useDragReorder>;
  confirmingDelete: boolean;
  error: { text: string; categories?: AmenityUsage[] } | null;
  usageOpen: boolean;
  onMove: (delta: -1 | 1) => void;
  onEdit: (amenity: CatalogAmenity, focus: "name" | "group", returnId: string) => void;
  onAskDelete: () => void;
  onCancelDelete: () => void;
  onDelete: () => void;
  onToggleUsage: () => void;
}) {
  const used = amenity.categories.length;
  const key = `amenity-${amenity.id}`;
  const usageId = `${key}-usage`;
  const cancelRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (confirmingDelete) cancelRef.current?.focus();
  }, [confirmingDelete]);

  const menu: MenuItem[] = [
    { label: "Редактировать", onSelect: () => onEdit(amenity, "name", `${key}-menu`) },
    { label: "Переместить в другую группу", onSelect: () => onEdit(amenity, "group", `${key}-menu`) },
    used > 0 ? { label: "Удалить", disabled: true, hint: inUseReason(used) } : { label: "Удалить", onSelect: onAskDelete },
  ];

  return (
    <li {...drag.rowProps(String(amenity.id))} className={`px-3 py-2 ${drag.rowClass(String(amenity.id))}`}>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 sm:flex-nowrap">
        <DragHandle id={`${key}-handle`} label={amenity.name} props={drag.handleProps(String(amenity.id))} />
        {/* Открывает правку только название: строка целиком не кнопка — рядом ссылки и действия */}
        <button
          id={`${key}-name`}
          type="button"
          onClick={() => onEdit(amenity, "name", `${key}-name`)}
          disabled={locked}
          className="min-w-0 flex-1 basis-40 rounded-lg px-1.5 py-1 text-left font-medium break-words transition hover:bg-accent-soft/60 disabled:opacity-60"
        >
          {amenity.name}
        </button>
        {used === 0 ? (
          <span className="px-1 text-xs opacity-60">Не используется</span>
        ) : (
          <button
            type="button"
            aria-expanded={usageOpen}
            aria-controls={usageOpen ? usageId : undefined}
            onClick={onToggleUsage}
            className="inline-flex min-h-7 items-center gap-1 rounded-full bg-black/5 px-2.5 text-xs text-black/70 transition hover:bg-accent-soft hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          >
            {categoriesCount(used)}
            <Chevron open={usageOpen} small />
          </button>
        )}
        <MoveButtons
          title={amenity.name}
          index={index}
          count={count}
          busy={reorderOff}
          onMove={onMove}
          upId={`${key}-up`}
          downId={`${key}-down`}
        />
        <RowMenu buttonId={`${key}-menu`} label={amenity.name} items={menu} />
      </div>
      {usageOpen && used > 0 && (
        <div id={usageId} className="ml-9 mt-1.5 pb-1">
          <AmenityUsageList categories={amenity.categories} />
        </div>
      )}
      {confirmingDelete && (
        <div className="ml-9 mt-1.5 flex flex-col gap-2 pb-1 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-sm font-medium">Удалить «{amenity.name}» из справочника?</p>
          <div className="flex gap-2">
            <button ref={cancelRef} type="button" onClick={onCancelDelete} disabled={locked} className={secondaryButton}>
              Отмена
            </button>
            <button type="button" onClick={onDelete} disabled={locked} className={dangerButton}>
              {locked ? "Удаляем…" : "Да, удалить"}
            </button>
          </div>
        </div>
      )}
      {error && (
        <div role="alert" className="ml-9 mt-1.5 flex flex-col gap-1.5 pb-1 text-sm text-red-700">
          <p>{error.text}</p>
          {error.categories && error.categories.length > 0 && <AmenityUsageList categories={error.categories} />}
        </div>
      )}
    </li>
  );
}
