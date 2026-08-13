"use client";

import { useEffect, useRef, useState } from "react";
import { useBooking } from "@/components/booking/BookingProvider";
import {
  availableWord,
  formatDateRange,
  guestsLabel,
  roomsWord,
  variantsWord,
} from "@/components/booking/formatting";
import {
  EMPTY_FILTERS,
  SORT_OPTIONS,
  hasActiveFilters,
  type CatalogControls,
  type CatalogFilters,
  type CatalogSort,
} from "@/components/rooms-catalog/catalogFilters";

interface Props {
  controls: CatalogControls;
  filters: CatalogFilters;
  onFiltersChange: (filters: CatalogFilters) => void;
  sort: CatalogSort;
  onSortChange: (sort: CatalogSort) => void;
  /** Сколько категорий показано после фильтров */
  shownCount: number;
  /** Сколько из них свободно; null — доступность ещё не известна */
  availableCount: number | null;
}

function toggleValue(list: string[], value: string): string[] {
  return list.includes(value) ? list.filter((item) => item !== value) : [...list, value];
}

function FilterChip({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={`rounded-full border px-3.5 py-1.5 text-sm transition ${
        active
          ? "border-accent bg-accent-soft/70 text-accent font-medium"
          : "border-black/12 hover:border-accent/40"
      }`}
    >
      {children}
    </button>
  );
}

/**
 * Строка над списком: слева — состояние поиска, справа — управление ассортиментом.
 * Правая часть рисуется только тогда, когда категорий действительно много
 * (см. deriveCatalogControls): при трёх номерах даты и число гостей уже фильтруют достаточно,
 * и строка остаётся просто заголовком.
 */
export function RoomsToolbar({
  controls,
  filters,
  onFiltersChange,
  sort,
  onSortChange,
  shownCount,
  availableCount,
}: Props) {
  const { checkIn, checkOut, adults, children, availability } = useBooking();
  const [panelOpen, setPanelOpen] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);

  const hasDates = Boolean(checkIn && checkOut);

  useEffect(() => {
    if (!panelOpen) return;
    function onClickOutside(e: MouseEvent) {
      if (panelRef.current && !panelRef.current.contains(e.target as Node)) setPanelOpen(false);
    }
    document.addEventListener("mousedown", onClickOutside);
    return () => document.removeEventListener("mousedown", onClickOutside);
  }, [panelOpen]);

  let heading = "Все номера";
  if (hasDates && availability.status === "loading") {
    heading = "Проверяем доступность";
  } else if (hasDates && availableCount !== null) {
    heading =
      availableCount > 0
        ? `${availableCount} ${roomsWord(availableCount)} ${availableWord(availableCount)}`
        : "На эти даты всё занято";
  }

  const showFeatureRow = controls.enabled && !controls.useFilterPanel && controls.features.length > 0;
  const showFilterButton =
    controls.enabled &&
    controls.useFilterPanel &&
    (controls.features.length > 0 || controls.beds.length > 0);
  const activeFilterCount = filters.features.length + filters.beds.length;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-4">
        <div className="min-w-0">
          <div className="flex items-center gap-3">
            <h2 className="text-2xl md:text-3xl font-semibold">{heading}</h2>
            <span className="shrink-0 rounded-full bg-accent-soft/70 px-3 py-1 text-xs font-medium text-accent">
              {shownCount} {variantsWord(shownCount)}
            </span>
          </div>

          {hasDates && checkIn && checkOut && (
            <p className="mt-1.5 text-sm opacity-65">
              {formatDateRange(checkIn, checkOut)} · {guestsLabel(adults, children)}
            </p>
          )}
        </div>

        {controls.enabled && (
          <div className="flex flex-wrap items-center gap-3">
            {controls.groups.length > 0 && (
              <div className="flex items-center gap-1 rounded-xl bg-accent-soft/40 p-1">
                <FilterChip
                  active={filters.group === null}
                  onClick={() => onFiltersChange({ ...filters, group: null })}
                >
                  Все
                </FilterChip>
                {controls.groups.map((group) => (
                  <FilterChip
                    key={group}
                    active={filters.group === group}
                    onClick={() => onFiltersChange({ ...filters, group })}
                  >
                    {group}
                  </FilterChip>
                ))}
              </div>
            )}

            {showFilterButton && (
              <div ref={panelRef} className="relative">
                <button
                  type="button"
                  onClick={() => setPanelOpen((v) => !v)}
                  aria-expanded={panelOpen}
                  className="rounded-xl border border-black/12 px-4 py-2 text-sm font-medium hover:border-accent/40 transition"
                >
                  Фильтры
                  {activeFilterCount > 0 && (
                    <span className="ml-1.5 text-accent">· {activeFilterCount}</span>
                  )}
                </button>

                {panelOpen && (
                  <div className="absolute right-0 top-full mt-2 z-30 w-72 rounded-2xl bg-card shadow-xl border border-black/5 p-4 space-y-4">
                    {controls.features.length > 0 && (
                      <div>
                        <p className="text-xs uppercase tracking-wide opacity-55 mb-2">Особенности</p>
                        <div className="flex flex-wrap gap-2">
                          {controls.features.map((feature) => (
                            <FilterChip
                              key={feature}
                              active={filters.features.includes(feature)}
                              onClick={() =>
                                onFiltersChange({
                                  ...filters,
                                  features: toggleValue(filters.features, feature),
                                })
                              }
                            >
                              {feature}
                            </FilterChip>
                          ))}
                        </div>
                      </div>
                    )}

                    {controls.beds.length > 0 && (
                      <div>
                        <p className="text-xs uppercase tracking-wide opacity-55 mb-2">Кровать</p>
                        <div className="flex flex-wrap gap-2">
                          {controls.beds.map((bed) => (
                            <FilterChip
                              key={bed}
                              active={filters.beds.includes(bed)}
                              onClick={() =>
                                onFiltersChange({ ...filters, beds: toggleValue(filters.beds, bed) })
                              }
                            >
                              {bed}
                            </FilterChip>
                          ))}
                        </div>
                      </div>
                    )}

                    {hasActiveFilters(filters) && (
                      <button
                        type="button"
                        onClick={() => onFiltersChange(EMPTY_FILTERS)}
                        className="text-sm text-accent font-medium hover:brightness-110 transition"
                      >
                        Сбросить фильтры
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}

            {controls.showSort && (
              <label className="flex items-center gap-2 text-sm">
                <span className="opacity-65">Сортировка</span>
                <select
                  value={sort}
                  onChange={(e) => onSortChange(e.target.value as CatalogSort)}
                  className="rounded-xl border border-black/12 bg-card px-3 py-2 text-sm font-medium
                    focus:outline-none focus:border-accent transition-colors"
                >
                  {SORT_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>
        )}
      </div>

      {showFeatureRow && (
        <div className="flex flex-wrap items-center gap-2">
          {controls.features.map((feature) => (
            <FilterChip
              key={feature}
              active={filters.features.includes(feature)}
              onClick={() =>
                onFiltersChange({ ...filters, features: toggleValue(filters.features, feature) })
              }
            >
              {feature}
            </FilterChip>
          ))}
          {hasActiveFilters(filters) && (
            <button
              type="button"
              onClick={() => onFiltersChange(EMPTY_FILTERS)}
              className="ml-1 text-sm text-accent font-medium hover:brightness-110 transition"
            >
              Сбросить
            </button>
          )}
        </div>
      )}
    </div>
  );
}
