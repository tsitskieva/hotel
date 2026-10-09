"use client";

import { useEffect, useId, useRef, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { siteConfig } from "@/config/site.config";
import { Button } from "@/components/ui/Button";
import { variantsWord } from "@/components/booking/formatting";

/** Высота панели для тех, кого она могла бы перекрыть: конец страницы (футер) и RequestReminder */
const HEIGHT_VAR = "--bottom-bar-height";

/**
 * Сколько строк список показывает целиком; со следующей его высота больше не растёт, строки
 * прокручиваются внутри. Предел считается по настоящим строкам (длинное название в две строки
 * выше), а не фиксированной высотой; следующая строка выглядывает наполовину — видно, что дальше есть ещё
 */
const VISIBLE_ROWS = 4;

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
 * «Посмотреть», «Очистить подборку» и переход в /booking (главное действие). «Посмотреть»
 * раскрывает над строкой компактный список названий с крестиками — не мини-каталог: ни фото,
 * ни цен. Строка действий остаётся во всю ширину, а список — отдельная поверхность по ширине
 * содержимого: справа от неё видна страница.
 *
 * Раскрытие немодальное: страница не затемняется и не блокируется, клик вне панели её не
 * сворачивает. Сворачивают «Скрыть» и Escape. Опустевшая подборка убирает панель вместе с
 * раскрытием — следующая появится свёрнутой. Куда уходит фокус, когда панели не стало, решает
 * страница (onRemove / onClear).
 *
 * Пока только от md: уже — прежняя строка «счётчик + переход», лист подборки для телефона — этап 4.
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
  const panelRef = useRef<HTMLDivElement>(null);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const removeRefs = useRef(new Map<string, HTMLButtonElement>());
  const listId = useId();
  const headingId = useId();
  const [expanded, setExpanded] = useState(false);
  // Список упёрся в предельную высоту и ниже есть ещё строки — внизу видна дымка
  const [moreBelow, setMoreBelow] = useState(false);

  const count = items.length;
  const visible = count > 0;
  const label = visible ? texts.count({ variantsLabel: `${count} ${variantsWord(count)}` }) : "";
  const announcement = !announce ? "" : visible ? label : texts.empty;

  // Подборка опустела — раскрытие уходит вместе с панелью: новая подборка начнётся свёрнутой
  if (!visible && expanded) setExpanded(false);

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

  // Предел высоты по строкам и есть ли что-то ниже видимой части: при прокрутке, смене ширины
  // (переносы названий), высоты окна и числа строк
  useEffect(() => {
    const list = listRef.current;
    if (!expanded || !list) return;
    const update = () => {
      // От последней видимой строки, а не от следующей: у последней строки списка нет нижней
      // границы, и при VISIBLE_ROWS + 1 строках предел был бы на пиксель ниже, чем при большем числе
      const last = list.children[VISIBLE_ROWS - 1] as HTMLElement | undefined;
      if (last && list.children.length > VISIBLE_ROWS) {
        list.style.setProperty("--shortlist-rows-height", `${last.offsetTop + last.offsetHeight * 1.5}px`);
      } else list.style.removeProperty("--shortlist-rows-height");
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
  }, [expanded, count]);

  // Escape сворачивает список, если фокус в панели или нигде: открытое меню сортировки или
  // фильтры закрываются своим Escape и список не трогают
  useEffect(() => {
    if (!expanded) return;

    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      const active = document.activeElement;
      const inside = !active || active === document.body || Boolean(panelRef.current?.contains(active));
      if (!inside) return;
      setExpanded(false);
      toggleRef.current?.focus({ preventScroll: true });
    }

    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [expanded]);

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
    <>
      {/* Живая область существует всегда: появившуюся вместе с панелью скринридер мог бы не озвучить */}
      <p role="status" className="sr-only">
        {announcement}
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
              <div className="px-6 max-md:hidden md:px-12">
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
                    <div className="relative mt-1">
                      <ul
                        ref={listRef}
                        className="overflow-y-auto overscroll-contain
                          max-h-[max(5.5rem,min(var(--shortlist-rows-height,18rem),calc(100dvh-var(--header-height)-20rem)))]"
                      >
                        {items.map((item) => (
                          <li
                            key={item.id}
                            className="flex items-center justify-between gap-4 border-b border-black/8 py-0.5 last:border-b-0"
                          >
                            <span className="min-w-0 text-sm [overflow-wrap:anywhere]">{item.name}</span>
                            <button
                              ref={(node) => {
                                if (node) removeRefs.current.set(item.id, node);
                                else removeRefs.current.delete(item.id);
                              }}
                              type="button"
                              onClick={() => remove(item.id)}
                              aria-label={texts.removeItem({ roomName: item.name })}
                              className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-xl leading-none
                                transition hover:bg-accent-soft/60 focus-visible:outline-2 focus-visible:outline-accent"
                            >
                              <span aria-hidden>×</span>
                            </button>
                          </li>
                        ))}
                      </ul>
                      {/* Дымка внизу: список продолжается и прокручивается. Исчезает у последней строки */}
                      {moreBelow && (
                        <div
                          aria-hidden
                          className="pointer-events-none absolute inset-x-0 bottom-0 h-10 bg-linear-to-t from-card to-transparent"
                        />
                      )}
                    </div>
                  </section>
                </div>
              </div>
            )}

            <div
              className="pointer-events-auto border-t border-black/10 bg-card/95 shadow-[0_-6px_20px_rgba(43,33,24,0.08)] backdrop-blur
                pb-[env(safe-area-inset-bottom)]"
            >
              <div className="px-6 md:px-12">
                <div className="mx-auto flex max-w-[var(--container-width)] flex-col gap-2.5 py-3 sm:flex-row sm:items-center sm:justify-between sm:gap-6">
                  <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
                    <p className="text-sm font-medium md:mr-2">{label}</p>
                    <button
                      ref={toggleRef}
                      type="button"
                      aria-expanded={expanded}
                      aria-controls={expanded ? listId : undefined}
                      onClick={() => setExpanded((current) => !current)}
                      className={`max-md:hidden ${viewActionClass}`}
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
    </>
  );
}
