"use client";

import { useEffect, useId, useRef, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { siteConfig } from "@/config/site.config";
import { Button } from "@/components/ui/Button";
import { variantsWord } from "@/components/booking/formatting";
import { CatalogSheet } from "@/components/rooms-catalog/CatalogSheet";
import { useMinWidth } from "@/components/rooms-catalog/useMinWidth";

/** Высота панели для тех, кого она могла бы перекрыть: конец страницы (футер) и RequestReminder */
const HEIGHT_VAR = "--bottom-bar-height";

/** Ширина, с которой состав раскрывается над панелью; уже — листом снизу. Та же граница, что у фильтров (`md`) */
const PANEL_QUERY = "(min-width: 48rem)";

type Mode = "panel" | "sheet";

/**
 * Сколько строк список над панелью показывает целиком; со следующей его высота больше не растёт,
 * строки прокручиваются внутри. Предел считается по настоящим строкам (длинное название в две строки
 * выше), а не фиксированной высотой; следующая строка выглядывает наполовину — видно, что дальше есть ещё
 */
const VISIBLE_ROWS = 4;
/** То же для листа на телефоне: там строки — единственное содержимое, поэтому их больше */
const SHEET_VISIBLE_ROWS = 5;

/** Вторичные действия панели текстовые, главное действие одно — переход в /booking */
const textActionBase =
  "min-h-10 rounded-lg px-2 text-sm transition focus-visible:outline-2 focus-visible:outline-accent";
/** «Посмотреть / Скрыть» — как «Сбросить все» у фильтров */
const viewActionClass = `${textActionBase} font-medium underline underline-offset-2 hover:text-accent-deep`;
/** «Очистить подборку» — реже и необратимо, поэтому тише: без подчёркивания, приглушённым цветом */
const clearActionClass = `${textActionBase} text-foreground/70 underline-offset-2 hover:text-foreground hover:underline`;

export interface ShortlistItem {
  id: string;
  name: string;
}

/**
 * Нижняя панель подборки каталога. Есть только при непустой подборке. Свёрнутая — счётчик,
 * «Посмотреть», от md ещё «Очистить подборку», и переход в /booking (главное действие).
 * «Посмотреть» показывает состав — названия с крестиками, не мини-каталог: ни фото, ни цен.
 *
 * Две модели, как у фильтров:
 *  - от md — немодальное раскрытие над строкой: компактная поверхность по ширине содержимого,
 *    строка действий остаётся во всю ширину. Страница не затемняется и не блокируется, клик вне
 *    панели её не сворачивает. Сворачивают «Скрыть» и Escape;
 *  - уже — модальный лист снизу (CatalogSheet, тот же, что у фильтров): «Очистить подборку» и
 *    переход — внутри. Закрывают «×», касание фона и Escape; фокус возвращается на «Посмотреть».
 * Окно пересекло границу при открытом составе — он закрывается. Опустевшая подборка убирает
 * панель вместе с раскрытием или листом — следующая появится свёрнутой. Куда уходит фокус, когда
 * панели не стало, решает страница (onRemove / onClear).
 *
 * fixed, а не sticky: панель не часть потока списка и держится у нижнего края на всём пути
 * до футера. z-30 — как у RequestReminder, ниже меню и шапки; напоминание поднимается над
 * панелью на её высоту (с раскрытым списком — тоже), конец страницы — тоже.
 */
export function ShortlistBar({
  items,
  href,
  announce,
  onRemove,
  onClear,
}: {
  /** Категории подборки в каноническом порядке «Рекомендуемые» — не по текущей выдаче фильтров */
  items: readonly ShortlistItem[];
  href: string;
  /** Гость менял подборку на этой странице: только тогда счётчик озвучивается — не при каждой загрузке */
  announce: boolean;
  onRemove: (id: string) => void;
  onClear: () => void;
}) {
  const texts = siteConfig.roomsPage.shortlist;
  const prefersReducedMotion = useReducedMotion();
  const isPanelWidth = useMinWidth(PANEL_QUERY);
  const mode: Mode = isPanelWidth ? "panel" : "sheet";
  const panelRef = useRef<HTMLDivElement>(null);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const listId = useId();
  const headingId = useId();
  const sheetTitleId = useId();
  const [openMode, setOpenMode] = useState<Mode | null>(null);

  const count = items.length;
  const visible = count > 0;
  const label = visible ? texts.count({ variantsLabel: `${count} ${variantsWord(count)}` }) : "";

  // Подборка опустела — раскрытие или лист уходят вместе с панелью: новая подборка начнётся
  // свёрнутой. Окно пересекло md — другой способ показа, открытый закрывается (как у фильтров)
  if (openMode !== null && (!visible || openMode !== mode)) setOpenMode(null);
  const expanded = openMode === "panel";
  const sheetOpen = openMode === "sheet";

  /* Объявления для скринридера — по изменению подборки, а не по каждой отрисовке. Пока открыт
     модальный лист, страница под ним inert и её живая область молчит — поэтому, пока лист открыт,
     изменения объявляет живая область внутри него. При открытии листа обе очищаются: закрытие не
     повторит уже сказанное, а следующее изменение снова прозвучит. Опустевшая подборка закрывает
     лист — «Подборка пуста» звучит уже со страницы */
  const [announcedCount, setAnnouncedCount] = useState(count);
  const [pageMessage, setPageMessage] = useState("");
  const [sheetMessage, setSheetMessage] = useState("");
  if (count !== announcedCount) {
    setAnnouncedCount(count);
    if (announce) {
      const text = visible ? label : texts.empty;
      if (sheetOpen && visible) setSheetMessage(text);
      else setPageMessage(text);
    }
  }

  useEffect(() => {
    const panel = panelRef.current;
    const root = document.documentElement;
    if (!visible || !panel) return;
    const update = () => root.style.setProperty(HEIGHT_VAR, `${panel.offsetHeight}px`);
    update();
    const observer = new ResizeObserver(update);
    observer.observe(panel);
    return () => {
      observer.disconnect();
      root.style.removeProperty(HEIGHT_VAR);
    };
  }, [visible]);

  // Escape сворачивает раскрытие, если фокус в панели или нигде: открытое меню сортировки или
  // фильтры закрываются своим Escape и список не трогают. Лист закрывает Escape сам
  useEffect(() => {
    if (!expanded) return;

    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      const active = document.activeElement;
      const inside = !active || active === document.body || Boolean(panelRef.current?.contains(active));
      if (!inside) return;
      setOpenMode(null);
      toggleRef.current?.focus({ preventScroll: true });
    }

    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [expanded]);

  function toggle() {
    if (openMode !== null) {
      setOpenMode(null);
      return;
    }
    if (mode === "sheet") {
      setPageMessage("");
      setSheetMessage("");
    }
    setOpenMode(mode);
  }

  function closeSheet() {
    setOpenMode(null);
    // Лист ещё в top layer, и кнопка под ним inert: фокус возвращается после закрытия
    requestAnimationFrame(() => toggleRef.current?.focus({ preventScroll: true }));
  }

  return (
    <>
      {/* Живая область существует всегда: появившуюся вместе с панелью скринридер мог бы не озвучить */}
      <p role="status" className="sr-only">
        {pageMessage}
      </p>

      <AnimatePresence>
        {visible && (
          /* Сама обёртка прозрачна и пропускает нажатия: справа от раскрытого списка — страница.
             Высоту (--bottom-bar-height) она меряет вместе со списком */
          <motion.div
            ref={panelRef}
            role="region"
            aria-label={texts.regionLabel}
            className="pointer-events-none fixed inset-x-0 bottom-0 z-30"
            initial={prefersReducedMotion ? { opacity: 0 } : { y: 48, opacity: 0 }}
            animate={prefersReducedMotion ? { opacity: 1 } : { y: 0, opacity: 1 }}
            exit={prefersReducedMotion ? { opacity: 0 } : { y: 48, opacity: 0 }}
            transition={prefersReducedMotion ? { duration: 0 } : { duration: 0.25, ease: [0.22, 1, 0.36, 1] }}
          >
            {expanded && (
              <div className="px-6 md:px-12">
                <div className="mx-auto max-w-[var(--container-width)]">
                  {/* По ширине содержимого: короткие названия — узкий блок, длинные переносятся на
                      пределе. Высота — по строкам до VISIBLE_ROWS; предел и от экрана, чтобы на
                      низком окне панель не съедала страницу: дальше прокручивается только список */}
                  <section
                    id={listId}
                    aria-labelledby={headingId}
                    className="pointer-events-auto w-max min-w-72 max-w-[min(100%,28rem)] rounded-t-2xl border border-b-0
                      border-black/10 bg-card px-5 pb-2 pt-4 shadow-[0_-6px_20px_rgba(43,33,24,0.08)]"
                  >
                    <h2 id={headingId} className="text-lg font-semibold">
                      {texts.heading}
                    </h2>
                    <ShortlistList
                      items={items}
                      onRemove={onRemove}
                      rowsLimit={VISIBLE_ROWS}
                      className="relative mt-1"
                      listClassName="overflow-y-auto overscroll-contain
                        max-h-[max(5.5rem,min(var(--shortlist-rows-height,18rem),calc(100dvh-var(--header-height)-20rem)))]"
                    />
                  </section>
                </div>
              </div>
            )}

            <div
              className="pointer-events-auto border-t border-black/10 bg-card/95 shadow-[0_-6px_20px_rgba(43,33,24,0.08)] backdrop-blur
                pb-[env(safe-area-inset-bottom)]"
            >
              <div className="px-6 md:px-12">
                <div className="mx-auto flex max-w-[var(--container-width)] flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between sm:gap-6">
                  {/* Телефон: счётчик и «Посмотреть» в строку, переход — во всю ширину под ними */}
                  <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1 sm:justify-start">
                    <p className="text-sm font-medium md:mr-2">{label}</p>
                    <button
                      ref={toggleRef}
                      type="button"
                      aria-expanded={openMode !== null}
                      aria-controls={expanded ? listId : undefined}
                      aria-haspopup={mode === "sheet" ? "dialog" : undefined}
                      onClick={toggle}
                      className={`max-sm:-mr-2 ${viewActionClass}`}
                    >
                      {expanded ? texts.hide : texts.view}
                    </button>
                    <button type="button" onClick={onClear} className={`max-md:hidden ${clearActionClass}`}>
                      {texts.clear}
                    </button>
                  </div>
                  <Button href={href} size="sm" emphasis="strong" className="w-full shrink-0 sm:w-auto">
                    {texts.proceed}
                    <span aria-hidden>→</span>
                  </Button>
                </div>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Лист — вне анимированной панели: исчезающая панель ещё четверть секунды в разметке, и
          оставшийся в ней модальный диалог держал бы страницу inert, не пуская на неё фокус */}
      {sheetOpen && (
        <CatalogSheet titleId={sheetTitleId} onClose={closeSheet}>
          <div className="flex items-center justify-between gap-3 border-b border-black/8 py-3 pl-5 pr-3">
            <h2 id={sheetTitleId} className="text-xl font-semibold">
              {texts.heading}
            </h2>
            <button
              type="button"
              onClick={closeSheet}
              aria-label={texts.closeSheet}
              className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-2xl leading-none
                transition hover:bg-accent-soft/60 focus-visible:outline-2 focus-visible:outline-accent"
            >
              <span aria-hidden>×</span>
            </button>
          </div>

          {/* Длинная подборка прокручивается внутри листа, действия внизу всегда видны. Лист не выше
              SHEET_VISIBLE_ROWS строк, а на низком экране — не выше самого листа (90dvh) */}
          <ShortlistList
            items={items}
            onRemove={onRemove}
            rowsLimit={SHEET_VISIBLE_ROWS}
            className="relative flex min-h-0 flex-1 flex-col"
            listClassName="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-1 max-h-(--shortlist-rows-height)"
          />

          <div className="flex flex-col items-stretch gap-1 border-t border-black/8 px-5 pb-[calc(0.75rem+env(safe-area-inset-bottom))] pt-2">
            <p role="status" className="sr-only">
              {sheetMessage}
            </p>
            <button type="button" onClick={onClear} className={`min-h-11 self-center ${clearActionClass}`}>
              {texts.clear}
            </button>
            <Button href={href} emphasis="strong" className="w-full">
              {texts.proceed}
              <span aria-hidden>→</span>
            </Button>
          </div>
        </CatalogSheet>
      )}
    </>
  );
}

/**
 * Названия подборки с крестиками — общий для раскрытия над панелью и листа. Убранную строку
 * заменяет фокус на крестике соседа; внизу дымка, пока ниже есть невидимые строки.
 */
function ShortlistList({
  items,
  onRemove,
  rowsLimit,
  className,
  listClassName,
}: {
  items: readonly ShortlistItem[];
  onRemove: (id: string) => void;
  /** Сколько строк видно целиком, прежде чем список начнёт прокручиваться; без него — сколько поместится */
  rowsLimit?: number;
  className: string;
  listClassName: string;
}) {
  const texts = siteConfig.roomsPage.shortlist;
  const listRef = useRef<HTMLUListElement>(null);
  const removeRefs = useRef(new Map<string, HTMLButtonElement>());
  // Ниже видимой части есть ещё строки — внизу видна дымка
  const [moreBelow, setMoreBelow] = useState(false);
  const count = items.length;

  // Предел высоты по строкам и есть ли что-то ниже видимой части: при прокрутке, смене ширины
  // (переносы названий), высоты окна и числа строк
  useEffect(() => {
    const list = listRef.current;
    if (!list) return;
    const update = () => {
      if (rowsLimit) {
        // От последней видимой строки, а не от следующей: у последней строки списка нет нижней
        // границы, и при rowsLimit + 1 строках предел был бы на пиксель ниже, чем при большем числе
        const last = list.children[rowsLimit - 1] as HTMLElement | undefined;
        if (last && list.children.length > rowsLimit) {
          list.style.setProperty("--shortlist-rows-height", `${last.offsetTop + last.offsetHeight * 1.5}px`);
        } else list.style.removeProperty("--shortlist-rows-height");
      }
      setMoreBelow(list.scrollTop + list.clientHeight < list.scrollHeight - 1);
    };
    const frame = requestAnimationFrame(update);
    list.addEventListener("scroll", update, { passive: true });
    const observer = new ResizeObserver(update);
    observer.observe(list);
    return () => {
      cancelAnimationFrame(frame);
      list.removeEventListener("scroll", update);
      observer.disconnect();
    };
  }, [count, rowsLimit]);

  function remove(id: string) {
    // Фокус — на крестик соседа, который встанет на место убранного (или предыдущего, если убран
    // последний в списке). Сосед остаётся в разметке, поэтому фокус можно перевести сразу.
    // Убрана единственная — панели не станет, фокус переводит страница
    const index = items.findIndex((item) => item.id === id);
    const neighbour = items[index + 1] ?? items[index - 1];
    if (neighbour) removeRefs.current.get(neighbour.id)?.focus({ preventScroll: true });
    onRemove(id);
  }

  return (
    <div className={className}>
      <ul ref={listRef} className={listClassName}>
        {items.map((item) => (
          <li
            key={item.id}
            className="flex items-center justify-between gap-4 border-b border-black/8 py-0.5 last:border-b-0"
          >
            <span className="min-w-0 text-base [overflow-wrap:anywhere] md:text-sm">{item.name}</span>
            {/* На телефоне — палец (44 px), от md — компактнее */}
            <button
              ref={(node) => {
                if (node) removeRefs.current.set(item.id, node);
                else removeRefs.current.delete(item.id);
              }}
              type="button"
              onClick={() => remove(item.id)}
              aria-label={texts.removeItem({ roomName: item.name })}
              className="-mr-2 inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-xl leading-none transition
                hover:bg-accent-soft/60 focus-visible:outline-2 focus-visible:outline-accent md:mr-0 md:h-9 md:w-9"
            >
              <span aria-hidden>×</span>
            </button>
          </li>
        ))}
      </ul>
      {/* Дымка внизу: список продолжается и прокручивается. Исчезает у последней строки */}
      {moreBelow && (
        <div aria-hidden className="pointer-events-none absolute inset-x-0 bottom-0 h-10 bg-linear-to-t from-card to-transparent" />
      )}
    </div>
  );
}
