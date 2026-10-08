"use client";

import { useEffect, useId, useMemo, useRef, useState, type RefObject } from "react";
import { siteConfig } from "@/config/site.config";
import { Button } from "@/components/ui/Button";
import { guestsWord, variantsWord } from "@/components/booking/formatting";
import { ChevronDownIcon } from "@/components/rooms-catalog/CatalogIcons";
import { useMinWidth } from "@/components/rooms-catalog/useMinWidth";
import {
  NO_CATALOG_FILTERS,
  activeFilterSections,
  applyCatalogFilters,
  canDecreaseCatalogGuests,
  canIncreaseCatalogGuests,
  hasActiveCatalogFilters,
  stepCatalogGuests,
  toggleCatalogAmenity,
  toggleCatalogGroup,
  type CatalogFilterOptions,
  type CatalogFilters,
  type CatalogRoom,
} from "@/lib/roomsCatalog";

/** Ширина, с которой фильтры открываются рядом с кнопкой; уже — листом снизу. Это `md` Tailwind */
const POPOVER_QUERY = "(min-width: 48rem)";

type Mode = "popover" | "sheet";

interface Props {
  /** Все категории каталога: по ним считается «Показать N вариантов» */
  rooms: readonly CatalogRoom[];
  options: CatalogFilterOptions;
  /** Применённые фильтры — по ним построен список на странице */
  applied: CatalogFilters;
  /** «Показать N вариантов»: черновик становится применённым */
  onApply: (filters: CatalogFilters) => void;
  /** Кнопка «Фильтры»: сюда возвращается фокус после закрытия и после снятия значения снаружи */
  buttonRef: RefObject<HTMLButtonElement | null>;
}

/**
 * Кнопка «Фильтры» и панель с тремя разделами: «Категория», «Количество гостей», «Удобства».
 *
 * Изменения внутри панели — черновик: список на странице и chips не меняются, пока не нажато
 * «Показать N вариантов». При каждом открытии черновик — копия применённого; закрытие любым
 * другим способом его выбрасывает. «Сбросить все» внутри панели очищает только черновик.
 *
 * Две модели взаимодействия, одна разметка разделов:
 *  - от `md` — немодальный popover под кнопкой: страница остаётся обычной (не затемняется, не
 *    блокируется, фокус не заперт). Закрывают клик вне панели, Escape и «×»;
 *  - уже — модальный лист снизу в нативном `<dialog>`: фон под затемнением и inert, фокус внутри,
 *    прокрутка страницы заблокирована. Закрывают «×», касание фона и Escape; жеста смахивания нет.
 * Если ширина окна пересекает границу при открытой панели, она закрывается вместе с черновиком.
 */
export function CatalogFiltersControl({ rooms, options, applied, onApply, buttonRef }: Props) {
  const texts = siteConfig.roomsPage.catalog;
  const isPopoverWidth = useMinWidth(POPOVER_QUERY);
  const mode: Mode = isPopoverWidth ? "popover" : "sheet";

  const [openMode, setOpenMode] = useState<Mode | null>(null);
  const [draft, setDraft] = useState<CatalogFilters>(applied);
  const wrapperRef = useRef<HTMLDivElement>(null);
  const panelId = useId();
  const titleId = useId();

  // Окно сменило ширину при открытой панели — режим другой, черновик выбрасываем
  if (openMode !== null && openMode !== mode) setOpenMode(null);
  const open = openMode !== null;

  const activeCount = activeFilterSections(applied);
  const draftCount = useMemo(() => applyCatalogFilters(rooms, draft).length, [rooms, draft]);

  function openPanel() {
    setDraft(applied);
    setOpenMode(mode);
  }

  function closePanel() {
    setOpenMode(null);
    // Модальный лист ещё в top layer, и кнопка под ним inert: фокус возвращается после закрытия
    requestAnimationFrame(() => buttonRef.current?.focus({ preventScroll: true }));
  }

  function applyDraft() {
    onApply(draft);
    setOpenMode(null);
  }

  // Popover: клик вне панели и Escape закрывают её и выбрасывают черновик
  useEffect(() => {
    if (openMode !== "popover") return;

    function onPointerDown(event: PointerEvent) {
      if (wrapperRef.current && !wrapperRef.current.contains(event.target as Node)) setOpenMode(null);
    }

    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      // Фокус возвращается на кнопку, только если он был в панели или нигде: чужой не отбираем
      const active = document.activeElement;
      const inside = !active || active === document.body || Boolean(wrapperRef.current?.contains(active));
      setOpenMode(null);
      if (inside) buttonRef.current?.focus({ preventScroll: true });
    }

    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [openMode, buttonRef]);

  // Разделы панели — только нужные: от их числа зависят колонки и ширина popover
  const sections = filterSections(options);

  const body = (
    <PanelBody
      options={options}
      sections={sections}
      draft={draft}
      onChange={setDraft}
      count={draftCount}
      titleId={titleId}
      onClose={closePanel}
      onApply={applyDraft}
    />
  );

  return (
    <div ref={wrapperRef} className="relative">
      <button
        ref={buttonRef}
        type="button"
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-controls={openMode === "popover" ? panelId : undefined}
        onClick={() => (open ? closePanel() : openPanel())}
        className={`inline-flex h-11 items-center rounded-xl border px-3.5 text-sm font-medium transition max-[359px]:px-3
          focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent md:px-4 ${
            activeCount > 0 || open ? "border-accent/60" : "border-black/12 hover:border-accent/40"
          } ${activeCount > 0 ? "bg-accent-soft/50" : "bg-card"}`}
      >
        {activeCount > 0 ? `${texts.filtersButton} · ${activeCount}` : texts.filtersButton}
      </button>

      {openMode === "popover" && (
        <Popover id={panelId} titleId={titleId} columns={sections.length}>
          {body}
        </Popover>
      )}
      {openMode === "sheet" && (
        <Sheet titleId={titleId} onClose={closePanel}>
          {body}
        </Sheet>
      )}
    </div>
  );
}

type Section = "category" | "guests" | "amenities";

function filterSections(options: CatalogFilterOptions): Section[] {
  return [
    ...(options.groups.length > 0 ? (["category"] as const) : []),
    ...(options.guestsMax !== null ? (["guests"] as const) : []),
    ...(options.amenities.length > 0 ? (["amenities"] as const) : []),
  ];
}

/** Ширина popover по числу колонок: панель широкая и невысокая, а не узкая «простыня» */
const POPOVER_WIDTH: Record<number, string> = {
  // Popover бывает только от md, где у контейнера поля 3rem с каждой стороны
  1: "w-[min(24rem,calc(100vw-6rem))]",
  2: "w-[min(42rem,calc(100vw-6rem))]",
  3: "w-[min(58rem,calc(100vw-6rem))]",
};

/** Немодальная панель под кнопкой: ничего вокруг не блокирует */
function Popover({ id, titleId, columns, children }: { id: string; titleId: string; columns: number; children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);

  // Низ панели с кнопками всегда в окне: при открытии и когда панель выросла (раскрыли группу
  // удобств) страница докручивается ровно настолько, насколько нужно. Отступы под шапку и нижнюю
  // панель подборки учитывает сам браузер (html: scroll-padding)
  useEffect(() => {
    const panel = ref.current;
    if (!panel) return;
    const observer = new ResizeObserver(() => panel.scrollIntoView({ block: "nearest" }));
    observer.observe(panel);
    return () => observer.disconnect();
  }, []);

  return (
    <div
      ref={ref}
      id={id}
      role="dialog"
      aria-labelledby={titleId}
      className={`absolute left-0 top-full z-30 mt-2 flex flex-col overflow-hidden rounded-2xl border border-black/8 bg-card shadow-xl
        max-h-[min(36rem,calc(100dvh-var(--header-height)-var(--bottom-bar-height,0px)-2rem))] ${POPOVER_WIDTH[columns] ?? POPOVER_WIDTH[3]}`}
    >
      {children}
    </div>
  );
}

/**
 * Модальный лист снизу. Нативный `<dialog>` даёт затемнение, inert фона, фокус внутри и Escape;
 * в top layer он выше любых fixed-панелей страницы, в том числе подборки.
 */
function Sheet({ titleId, onClose, children }: { titleId: string; onClose: () => void; children: React.ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    dialog.showModal();
    const root = document.documentElement;
    const previous = root.style.overflow;
    root.style.overflow = "hidden";
    return () => {
      root.style.overflow = previous;
    };
  }, []);

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      // Escape: диалог закрывается сам и сообщает об этом — закрываем и панель
      onClose={onClose}
      // Касание фона (за пределами листа) закрывает: лист занимает всю площадь диалога
      onClick={(event) => event.target === ref.current && onClose()}
      className="catalog-sheet fixed inset-x-0 bottom-0 top-auto m-0 max-h-[90dvh] w-full max-w-none overflow-hidden
        rounded-b-none rounded-t-2xl bg-card p-0 text-foreground shadow-2xl backdrop:bg-black/45"
    >
      <div className="flex max-h-[90dvh] flex-col">{children}</div>
    </dialog>
  );
}

/** Колонки сетки разделов от md: удобствам — больше места, счётчику гостей — не уже самого счётчика */
const COLUMN: Record<Section, string> = {
  category: "minmax(0,1fr)",
  guests: "minmax(13.5rem,1fr)",
  amenities: "minmax(0,1.4fr)",
};

function gridColumns(sections: Section[]): string {
  return sections.map((section) => COLUMN[section]).join(" ");
}

const sectionTitleClass = "font-sans! text-sm font-semibold";
const sectionClass = "px-5 py-4 md:min-h-0 md:overflow-y-auto md:overscroll-contain md:px-6 md:py-5";

function PanelBody({
  options,
  sections,
  draft,
  onChange,
  count,
  titleId,
  onClose,
  onApply,
}: {
  options: CatalogFilterOptions;
  sections: Section[];
  draft: CatalogFilters;
  onChange: (filters: CatalogFilters) => void;
  count: number;
  titleId: string;
  onClose: () => void;
  onApply: () => void;
}) {
  const texts = siteConfig.roomsPage.catalog;
  const ids = { category: useId(), guests: useId(), amenities: useId() };
  const empty = count === 0;

  return (
    <>
      <div className="flex items-center justify-between gap-3 border-b border-black/8 py-3 pl-5 pr-3 md:pl-6">
        <h2 id={titleId} className="text-xl font-semibold">
          {texts.panelTitle}
        </h2>
        <button
          type="button"
          onClick={onClose}
          aria-label={texts.closePanel}
          className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-2xl leading-none
            transition hover:bg-accent-soft/60 focus-visible:outline-2 focus-visible:outline-accent"
        >
          <span aria-hidden>×</span>
        </button>
      </div>

      {/* Телефон — разделы друг под другом, прокручивается весь лист. От md — колонками рядом, с
          вертикальными разделителями, и каждая колонка прокручивается сама: раскрытые удобства не
          уводят «Категорию» и «Гостей» из вида */}
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain md:flex md:overflow-hidden">
        <div
          className="grid grid-cols-1 divide-y divide-black/8 md:min-h-0 md:flex-1 md:grid-cols-(--filter-columns)
            md:grid-rows-[minmax(0,1fr)] md:divide-x md:divide-y-0"
          style={{ "--filter-columns": gridColumns(sections) } as React.CSSProperties}
        >
          {sections.includes("category") && (
            <section aria-labelledby={ids.category} className={sectionClass}>
              <h3 id={ids.category} className={sectionTitleClass}>
                {texts.sections.category}
              </h3>
              <ul className="mt-2">
                {options.groups.map((group) => (
                  <li key={group}>
                    <CheckRow
                      checked={draft.groups.includes(group)}
                      onChange={() => onChange(toggleCatalogGroup(draft, group))}
                      label={group}
                    />
                  </li>
                ))}
              </ul>
            </section>
          )}

          {sections.includes("guests") && options.guestsMax !== null && (
            <section aria-labelledby={ids.guests} className={sectionClass}>
              <h3 id={ids.guests} className={sectionTitleClass}>
                {texts.sections.guests}
              </h3>
              <GuestsCounter
                value={draft.guests}
                max={options.guestsMax}
                onChange={(guests) => onChange({ ...draft, guests })}
              />
            </section>
          )}

          {sections.includes("amenities") && (
            <section aria-labelledby={ids.amenities} className={sectionClass}>
              <h3 id={ids.amenities} className={sectionTitleClass}>
                {texts.sections.amenities}
              </h3>
              <AmenityGroups options={options} draft={draft} onChange={onChange} />
            </section>
          )}
        </div>
      </div>

      <div className="border-t border-black/8 px-5 pb-[calc(0.75rem+env(safe-area-inset-bottom))] pt-3 md:px-6 md:pb-3">
        <p role="status" className={empty ? "mb-3 text-sm" : undefined}>
          {empty && (
            <>
              <span className="font-medium">{texts.nothingFound}.</span> {texts.nothingFoundHint}
            </>
          )}
        </p>
        <div className="flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => onChange(NO_CATALOG_FILTERS)}
            disabled={!hasActiveCatalogFilters(draft)}
            className="min-h-11 shrink-0 rounded-xl px-1 text-sm font-medium underline underline-offset-2 transition
              hover:text-accent-deep focus-visible:outline-2 focus-visible:outline-accent disabled:no-underline disabled:opacity-40"
          >
            {texts.resetAll}
          </button>
          <Button onClick={onApply} disabled={empty} emphasis="strong" className="min-w-0 flex-1 md:flex-none">
            {texts.apply({ variantsLabel: `${count} ${variantsWord(count)}` })}
          </Button>
        </div>
      </div>
    </>
  );
}

/**
 * Удобства — группы-аккордеон, по умолчанию свёрнуты (одна-единственная группа раскрыта: сворачивать
 * нечего). Сворачивание только прячет список: выбор в черновике остаётся, а у свёрнутой группы с
 * выбором виден счётчик «Комфорт · 2». Состояние групп живёт, пока открыта панель.
 */
function AmenityGroups({
  options,
  draft,
  onChange,
}: {
  options: CatalogFilterOptions;
  draft: CatalogFilters;
  onChange: (filters: CatalogFilters) => void;
}) {
  const [expanded, setExpanded] = useState<string[]>(() =>
    options.amenities.length === 1 ? [options.amenities[0]!.key] : []
  );
  const baseId = useId();

  return (
    // Второй уровень под заголовком «Удобства»: отступ от заголовка, список строк одной высоты между
    // тонкими линиями; названия групп мельче и легче заголовка раздела, стрелки и «· N» приглушены
    <div className="mt-3 divide-y divide-black/6 border-y border-black/6">
      {options.amenities.map((group) => {
        const isOpen = expanded.includes(group.key);
        const selected = group.items.filter((item) => draft.amenities.includes(item)).length;
        const listId = `${baseId}-${group.key}`;
        return (
          <div key={group.key}>
            <h4 className="font-sans!">
              <button
                type="button"
                aria-expanded={isOpen}
                aria-controls={listId}
                onClick={() =>
                  setExpanded((current) => (isOpen ? current.filter((key) => key !== group.key) : [...current, group.key]))
                }
                className="flex min-h-11 w-full items-center justify-between gap-3 py-2 text-left text-[13px] leading-5 font-normal
                  text-foreground/85 transition hover:text-accent-deep focus-visible:outline-2 focus-visible:-outline-offset-2
                  focus-visible:outline-accent"
              >
                <span className="min-w-0">
                  {group.title}
                  {selected > 0 && <span className="text-foreground/50">{` · ${selected}`}</span>}
                </span>
                <ChevronDownIcon
                  className={`h-4 w-4 shrink-0 text-foreground/40 transition-transform ${isOpen ? "" : "-rotate-90"}`}
                />
              </button>
            </h4>
            <ul id={listId} hidden={!isOpen} className="pb-2">
              {group.items.map((item) => (
                <li key={item}>
                  <CheckRow
                    checked={draft.amenities.includes(item)}
                    onChange={() => onChange(toggleCatalogAmenity(draft, item))}
                    label={item}
                  />
                </li>
              ))}
            </ul>
          </div>
        );
      })}
    </div>
  );
}

function CheckRow({ checked, onChange, label }: { checked: boolean; onChange: () => void; label: string }) {
  return (
    <label className="flex min-h-11 cursor-pointer items-start gap-3 py-2 md:min-h-9 md:py-1.5">
      <input
        type="checkbox"
        checked={checked}
        onChange={onChange}
        className="mt-0.5 h-[18px] w-[18px] shrink-0 cursor-pointer accent-accent focus-visible:outline-2 focus-visible:outline-offset-2
          focus-visible:outline-accent"
      />
      <span className="min-w-0 break-words text-sm leading-snug">{label}</span>
    </label>
  );
}

/** `Любое ↔ 1 … max`: правила шага — lib/roomsCatalog.ts. Это фильтр вместимости, а не состав гостей */
function GuestsCounter({
  value,
  max,
  onChange,
}: {
  value: number | null;
  max: number;
  onChange: (value: number | null) => void;
}) {
  const texts = siteConfig.roomsPage.catalog;
  const stepClass =
    "inline-flex h-11 w-11 shrink-0 items-center justify-center text-lg leading-none transition hover:bg-accent-soft/50 " +
    "focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent " +
    "disabled:cursor-not-allowed disabled:text-foreground/30 disabled:hover:bg-transparent";

  return (
    <div className="mt-3 inline-flex items-stretch overflow-hidden rounded-xl border border-black/12">
      <button
        type="button"
        aria-label={texts.guestsLess}
        disabled={!canDecreaseCatalogGuests(value)}
        onClick={() => onChange(stepCatalogGuests(value, -1, max))}
        className={stepClass}
      >
        <span aria-hidden>−</span>
      </button>
      <span
        aria-live="polite"
        className="flex min-w-24 items-center justify-center border-x border-black/12 px-2 text-sm font-medium tabular-nums"
      >
        {value === null ? texts.guestsAny : `${value} ${guestsWord(value)}`}
      </span>
      <button
        type="button"
        aria-label={texts.guestsMore}
        disabled={!canIncreaseCatalogGuests(value, max)}
        onClick={() => onChange(stepCatalogGuests(value, 1, max))}
        className={stepClass}
      >
        <span aria-hidden>+</span>
      </button>
    </div>
  );
}
