"use client";

import type { RefObject } from "react";
import { siteConfig } from "@/config/site.config";
import { useBooking } from "@/components/booking/BookingProvider";
import { categoriesWord, formatDateRange, guestsWord, nightsWord } from "@/components/booking/formatting";
import { CatalogFiltersControl } from "@/components/rooms-catalog/CatalogFiltersPanel";
import { CatalogSortMenu } from "@/components/rooms-catalog/CatalogSortMenu";
import { RoomsViewSwitch } from "@/components/rooms-catalog/RoomsViewSwitch";
import {
  NO_CATALOG_FILTERS,
  catalogFilterValues,
  hasActiveCatalogFilters,
  removeCatalogFilterValue,
  type CatalogFilterOptions,
  type CatalogFilterValue,
  type CatalogFilters,
  type CatalogRoom,
  type CatalogSort,
} from "@/lib/roomsCatalog";
import type { CatalogView } from "@/lib/roomsCatalogView";

interface Props {
  /** Все категории каталога — для «Показать N вариантов» в панели фильтров */
  rooms: readonly CatalogRoom[];
  options: CatalogFilterOptions;
  /** Применённые фильтры */
  filters: CatalogFilters;
  onFiltersChange: (filters: CatalogFilters) => void;
  /** Фильтры применены из панели: фокус на заголовок списка */
  onFiltersApplied: () => void;
  sort: CatalogSort;
  onSortChange: (sort: CatalogSort) => void;
  /** Сортировка нужна, если в исходном каталоге больше одной категории; от фильтров не зависит */
  showSort: boolean;
  /** Вид каталога («Список / Сетка»): переключатель стоит рядом с сортировкой, виден от lg, показывается вместе с ней */
  view: CatalogView;
  onViewChange: (view: CatalogView) => void;
  /** Сколько категорий показано после применённых фильтров */
  shownCount: number;
  /** Сюда переводится фокус после применения фильтров */
  headingRef?: React.Ref<HTMLHeadingElement>;
  /** Кнопка «Фильтры»: через неё пустая выдача открывает панель («Изменить фильтры») */
  filtersButtonRef: RefObject<HTMLButtonElement | null>;
}

function chipLabel(value: CatalogFilterValue): string {
  return value.kind === "guests" ? `${value.value} ${guestsWord(value.value)}` : value.value;
}

/**
 * Верх каталога: заголовок «Все номера» с числом видимых категорий, строка дат, ниже — управление.
 * Заголовок не зависит от поиска, фильтров и сортировки; строка дат — только даты и число ночей.
 * Управление: «Фильтры · N» и chips применённых значений слева, сортировка справа;
 * на телефоне chips уходят отдельной строкой под кнопку и сортировку. Справа от сортировки — переключатель
 * вида «Список / Сетка» (от lg).
 */
export function RoomsToolbar({
  rooms,
  options,
  filters,
  onFiltersChange,
  onFiltersApplied,
  sort,
  onSortChange,
  showSort,
  view,
  onViewChange,
  shownCount,
  headingRef,
  filtersButtonRef,
}: Props) {
  const texts = siteConfig.roomsPage.catalog;
  const { checkIn, checkOut, nights } = useBooking();

  const hasDates = Boolean(checkIn && checkOut);
  const chips = catalogFilterValues(filters, options);

  // Значение снято снаружи панели: кнопки, на которой был фокус, больше нет — фокус на «Фильтры»
  function changeFilters(next: CatalogFilters) {
    onFiltersChange(next);
    requestAnimationFrame(() => filtersButtonRef.current?.focus({ preventScroll: true }));
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="min-w-0">
        {/* Капсула стоит по базовой линии заголовка и приподнята так, что её центр приходится между
            серединой строчных и серединой заглавных букв (измерено по шрифту заголовка: 24 / 30 px) —
            по центру строки она висела выше текста, по базовой линии проваливалась ниже */}
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-2">
          <h2 ref={headingRef} tabIndex={-1} className="text-2xl md:text-3xl font-semibold focus:outline-none">
            {texts.heading}
          </h2>
          {/* Число меняется при каждом применении и снятии фильтра — озвучивается само, поэтому на
              заголовок оно не навешено (фокус на нём прочитал бы число второй раз) */}
          <span
            aria-live="polite"
            aria-atomic="true"
            className="shrink-0 -translate-y-[3.5px] rounded-full bg-accent-soft/70 px-3 py-1 text-xs font-medium text-accent-deep md:-translate-y-[5px]"
          >
            {shownCount} {categoriesWord(shownCount)}
          </span>
        </div>

        {hasDates && checkIn && checkOut && (
          <p className="mt-1.5 text-sm opacity-65">
            {formatDateRange(checkIn, checkOut)} · {nights} {nightsWord(nights)}
          </p>
        )}
      </div>

      {(options.any || showSort) && (
        /* Сетка, а не перенос строки: на телефоне первая строка — «Фильтры» и сортировка — не ломается
           даже на 320 px (сортировка сжимается), chips — отдельной строкой под ними; от md —
           кнопка, chips и сортировка в одну строку, сортировка справа */
        <div className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-2 gap-y-3 max-[359px]:gap-x-1.5 md:grid-cols-[auto_minmax(0,1fr)_auto] md:items-start md:gap-x-3">
          {options.any && (
            <div className="col-start-1 row-start-1">
              <CatalogFiltersControl
                rooms={rooms}
                options={options}
                applied={filters}
                onApply={(next) => {
                  onFiltersChange(next);
                  onFiltersApplied();
                }}
                buttonRef={filtersButtonRef}
              />
            </div>
          )}

          {/* Телефон: chips — одна строка во всю ширину экрана (до краёв, за поля контейнера), которая
              прокручивается вбок сама по себе; следующий chip выглядывает из-за края. Полоса прокрутки
              скрыта, вертикальный отступ — под обводку фокуса. От md — переносятся, как раньше */}
          {chips.length > 0 && (
            <ul
              className="col-span-2 row-start-2 -mx-6 -my-1 flex items-center gap-2 overflow-x-auto overscroll-x-contain px-6 py-1
                [scrollbar-width:none] [&::-webkit-scrollbar]:hidden
                md:col-span-1 md:col-start-2 md:row-start-1 md:mx-0 md:my-0 md:min-h-11 md:flex-wrap md:overflow-visible md:p-0"
            >
              {chips.map((chip) => (
                <li key={`${chip.kind}:${chip.value}`} className="shrink-0 md:max-w-full md:shrink">
                  {/* Телефон: chip не шире ~15rem, длинное название — многоточием, «×» всегда виден;
                      полное название — в доступном имени кнопки. От md — переносится, как раньше */}
                  <button
                    type="button"
                    onClick={() => changeFilters(removeCatalogFilterValue(filters, chip))}
                    aria-label={texts.removeFilter({ label: chipLabel(chip) })}
                    className="inline-flex min-h-9 max-w-[min(15rem,72vw)] items-center gap-2 rounded-full border md:max-w-full border-accent/30 bg-accent-soft/60
                      px-3.5 text-sm transition hover:border-accent/60 focus-visible:outline-2 focus-visible:outline-offset-2
                      focus-visible:outline-accent"
                  >
                    <span className="min-w-0 truncate text-left md:overflow-visible md:whitespace-normal md:break-words">{chipLabel(chip)}</span>
                    <span aria-hidden className="shrink-0 text-base leading-none">
                      ×
                    </span>
                  </button>
                </li>
              ))}
              {/* На телефоне «Сбросить все» только в панели фильтров */}
              {hasActiveCatalogFilters(filters) && (
                <li className="max-md:hidden">
                  <button
                    type="button"
                    onClick={() => changeFilters(NO_CATALOG_FILTERS)}
                    className="min-h-9 rounded-lg px-2 text-sm font-medium underline underline-offset-2 transition
                      hover:text-accent-deep focus-visible:outline-2 focus-visible:outline-accent"
                  >
                    {texts.resetAll}
                  </button>
                </li>
              )}
            </ul>
          )}
          {showSort && (
            <div className="col-start-2 row-start-1 flex min-w-0 max-w-full items-center justify-self-end gap-2 md:col-start-3">
              <CatalogSortMenu value={sort} onChange={onSortChange} />
              {/* Вне панели фильтров: вид — не фильтр и не сортировка, на выдачу не влияет */}
              <RoomsViewSwitch value={view} onChange={onViewChange} />
            </div>
          )}
        </div>
      )}
    </div>
  );
}
