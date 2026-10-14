"use client";

import Link from "next/link";
import { useState } from "react";
import { fieldClass } from "@/components/admin/rooms/roomAdmin";
import { DragHandle, useDragReorder } from "@/components/admin/services/reorder";
import { ROOM_AMENITY_GROUPS, amenityNameKey, type RoomAmenityGroupKey } from "@/lib/roomAmenityGroups";

/** Удобство каталога в редакторе категории */
export interface PickerAmenity {
  id: number;
  name: string;
  group: RoomAmenityGroupKey;
}

/** Каталог удобств — раздел «Номера», вкладка «Удобства номеров» */
export const AMENITY_CATALOG_PATH = "/admin/rooms/amenities";

/**
 * Выбор удобств категории из общего каталога (задача 20, этап 7). Создавать удобства здесь нельзя —
 * только в каталоге, чтобы одно и то же не заводили заново для каждой категории. Выбор входит в
 * общую форму категории и сохраняется её кнопкой «Сохранить».
 *
 * `selected` упорядочен: это порядок категории — карточка номера показывает удобства по нему
 * (сколько помещается в две строки), полный список и группы на странице номера — тоже. Новое
 * отмеченное встаёт в конец; переставляют перетаскиванием или кнопками ↑/↓.
 */
export function CategoryAmenitiesPicker({
  catalog,
  selected,
  onChange,
  orderOpen,
  onOrderOpenChange,
}: {
  catalog: PickerAmenity[];
  selected: number[];
  onChange: (ids: number[]) => void;
  /** Блок порядка раскрыт; хранит редактор, чтобы смена вкладки и обновление страницы его не сбрасывали */
  orderOpen: boolean;
  onOrderOpenChange: (open: boolean) => void;
}) {
  const [query, setQuery] = useState("");
  // «Все» — весь каталог, «Выбранные» — только отмеченные в этой категории
  const [mode, setMode] = useState<"all" | "selected">("all");
  const chosen = new Set(selected);
  const key = amenityNameKey(query);
  const visible = catalog.filter((a) => (mode === "all" || chosen.has(a.id)) && (key === "" || amenityNameKey(a.name).includes(key)));
  const hiddenChosen = selected.filter((id) => !visible.some((a) => a.id === id)).length;

  function toggle(id: number, on: boolean) {
    onChange(on ? [...selected, id] : selected.filter((x) => x !== id));
  }

  // Несохранённые правки при уходе защищает общее предупреждение редактора (useUnsavedGuard)
  const catalogLink = (
    <Link href={AMENITY_CATALOG_PATH} className="underline underline-offset-2 hover:no-underline">
      каталоге удобств
    </Link>
  );

  return (
    <div id="field-amenities" className="flex flex-col gap-4">
      <p className="text-sm opacity-70 max-w-3xl">
        Отметьте, что есть в номере: на странице номера удобства идут по группам, группа без отмеченных не показывается.
        Нужного нет в списке — добавьте его в {catalogLink}, затем выберите здесь.
      </p>

      {catalog.length === 0 ? (
        <p className="text-sm">В каталоге пока нет удобств. Добавьте их в {catalogLink}.</p>
      ) : (
        <>
          <div className="flex flex-col gap-1.5 sm:flex-row sm:items-end sm:gap-4">
            <div className="flex flex-col gap-1.5 sm:w-80">
              <label htmlFor="amenity-filter" className="text-sm font-medium">
                Найти удобство
              </label>
              <input
                id="amenity-filter"
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                // Enter в поиске не отправляет форму категории
                onKeyDown={(e) => e.key === "Enter" && e.preventDefault()}
                aria-describedby="amenity-filter-status"
                className={fieldClass}
              />
            </div>
            <div role="group" aria-label="Какие удобства показывать" className="flex gap-1.5 sm:pb-1">
              {(
                [
                  ["all", "Все"],
                  ["selected", "Выбранные"],
                ] as const
              ).map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  aria-pressed={mode === value}
                  onClick={() => setMode(value)}
                  className={`min-h-8 rounded-full border px-3 text-sm transition ${
                    mode === value ? "border-accent bg-accent-soft text-accent-deep font-medium" : "border-black/10 hover:bg-accent-soft/60"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
            <p id="amenity-filter-status" aria-live="polite" className="text-sm opacity-70 sm:pb-2.5">
              Выбрано: {selected.length} из {catalog.length}
              {hiddenChosen > 0 && ` · ${hiddenChosen} скрыто фильтром, но остаётся выбранным`}
            </p>
          </div>

          {visible.length === 0 ? (
            <p className="text-sm opacity-70">{mode === "selected" && key === "" ? "Пока ничего не выбрано." : "Ничего не найдено."}</p>
          ) : (
            <div className="grid gap-x-6 gap-y-5 sm:grid-cols-2 xl:grid-cols-4">
              {ROOM_AMENITY_GROUPS.map(({ key: group, title }) => {
                const items = visible.filter((a) => a.group === group);
                if (items.length === 0) return null;
                return (
                  <fieldset key={group} className="min-w-0 flex flex-col gap-1">
                    <legend className="mb-1 text-sm font-semibold">{title}</legend>
                    {items.map((amenity) => (
                      <label key={amenity.id} className="flex items-start gap-2.5 py-1 text-sm cursor-pointer">
                        <input
                          type="checkbox"
                          checked={chosen.has(amenity.id)}
                          onChange={(e) => toggle(amenity.id, e.target.checked)}
                          className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--accent)]"
                        />
                        <span className="break-words min-w-0">{amenity.name}</span>
                      </label>
                    ))}
                  </fieldset>
                );
              })}
            </div>
          )}

          <AmenityOrder catalog={catalog} selected={selected} onChange={onChange} open={orderOpen} onOpenChange={onOrderOpenChange} />
        </>
      )}
    </div>
  );
}

const orderButton =
  "inline-flex h-8 w-8 items-center justify-center rounded-lg border border-black/10 text-sm transition hover:bg-accent-soft/60 disabled:opacity-40 disabled:hover:bg-transparent";

/**
 * Порядок выбранных удобств в категории: перетаскивание за ручку (общий механизм админки, он же работает пальцем) и
 * кнопки ↑/↓ (клавиатура). Порядок меняется в черновике формы и сохраняется кнопкой «Сохранить» категории.
 */
function AmenityOrder({
  catalog,
  selected,
  onChange,
  open,
  onOpenChange,
}: {
  catalog: PickerAmenity[];
  selected: number[];
  onChange: (ids: number[]) => void;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [announce, setAnnounce] = useState("");
  const names = new Map(catalog.map((a) => [a.id, a.name]));

  function reorder(next: number[], text: string) {
    onChange(next);
    setAnnounce(text);
  }

  function moveTo(from: number, to: number) {
    if (from === to || to < 0 || to >= selected.length) return;
    const next = [...selected];
    const [id] = next.splice(from, 1);
    next.splice(to, 0, id);
    reorder(next, `«${names.get(id) ?? id}» — ${to + 1}-е из ${next.length}`);
  }

  const drag = useDragReorder({
    listId: "category-amenities",
    ids: selected.map(String),
    disabled: false,
    onReorder: (next) => {
      const ids = next.map(Number);
      reorder(ids, `Порядок удобств изменён. Первое — «${names.get(ids[0]!) ?? ids[0]}»`);
    },
  });

  if (selected.length === 0) return null;

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-sm font-semibold" id="amenity-order-heading">
          Порядок на карточке · {selected.length}
        </h3>
        <button
          type="button"
          onClick={() => onOpenChange(!open)}
          aria-expanded={open}
          aria-controls="amenity-order-list"
          className="text-sm text-accent-deep underline-offset-2 hover:underline"
        >
          {open ? "Свернуть" : "Развернуть"}
        </button>
      </div>
      <p className="text-xs opacity-60">
        Карточка показывает выбранные удобства в этом порядке — сколько поместится в две строки, остальные открываются по «Ещё N». Порядок только
        этой категории и не зависит от порядка в каталоге удобств.
      </p>
      <ol id="amenity-order-list" hidden={!open} aria-labelledby="amenity-order-heading" className="flex flex-col gap-1.5 max-w-xl">
        {selected.map((id, index) => {
          const name = names.get(id) ?? `Удобство ${id}`;
          return (
            <li
              key={id}
              {...drag.rowProps(String(id))}
              className={`flex items-center gap-2 rounded-xl border border-black/10 bg-background px-2 py-1.5 text-sm ${drag.rowClass(String(id))}`}
            >
              <DragHandle label={name} props={drag.handleProps(String(id))} />
              <span className="w-5 text-xs tabular-nums opacity-50">{index + 1}</span>
              <span className="min-w-0 flex-1 break-words">{name}</span>
              <button type="button" onClick={() => moveTo(index, index - 1)} disabled={index === 0} aria-label={`Выше: «${name}»`} className={orderButton}>
                ↑
              </button>
              <button
                type="button"
                onClick={() => moveTo(index, index + 1)}
                disabled={index === selected.length - 1}
                aria-label={`Ниже: «${name}»`}
                className={orderButton}
              >
                ↓
              </button>
            </li>
          );
        })}
      </ol>
      <p aria-live="polite" className="sr-only">
        {announce}
      </p>
    </div>
  );
}
