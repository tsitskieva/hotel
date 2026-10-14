"use client";

import Link from "next/link";
import { moveTo } from "@/lib/reorderList";
import {
  busyChanged,
  cancelDrag,
  commitIgnored,
  computeGridLayout,
  computeLayout,
  dropDrag,
  fireCommit,
  isLive,
  moveDrag,
  startDrag,
  type DragLayout,
  type DragState,
  type GridRect,
  type RowRect,
} from "@/lib/dragReorder";
import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
} from "react";

/**
 * Перетаскивание порядка и меню строки для админки. Библиотек перетаскивания в проекте нет и ради этого не
 * добавлялось: порядок меняется за ручку-«хваталку» указателем (мышь, палец, перо — pointer events с захватом,
 * `touch-action: none` только у самой ручки, прокрутка страницы остаётся свободной) и с клавиатуры стрелками на
 * ручке. Кнопки ↑/↓ в строках — равноправная альтернатива. Один механизм на все списки админки с ручкой
 * («Страница „Услуги“», справочник удобств номеров, порядок удобств в категории).
 *
 * Как это выглядит и работает (расчёт — lib/dragReorder.ts):
 * - перенос начинается, только когда указатель сдвинулся дальше порога (4 px мышью, 8 px пальцем и пером): обычный
 *   щелчок по ручке ничего не делает; кнопки, флажки и меню в строке перенос не запускают — он стартует только с ручки;
 * - поднятая строка идёт за указателем (в пределах списка), соседние плавно сдвигаются и освобождают ей место;
 * - при отпускании строка встаёт на новое место с короткой анимацией, затем уходит запрос — один раз; пока список
 *   не пришёл новым порядком, строки остаются на новых местах (без скачка), а если запись не изменила порядок —
 *   возвращаются на прежние;
 * - Escape, `pointercancel`, потеря захвата, блокировка списка, смена состава (фильтр, обновление) и уход со
 *   страницы отменяют перенос без записи и снимают его состояние;
 * - при `prefers-reduced-motion: reduce` анимаций сдвига нет (строка по-прежнему идёт за указателем).
 * Перетаскивание меняет порядок только внутри своего списка (`listId`); публикацию, представление, категорию и
 * группу не трогает.
 *
 * `grid` — плитки в несколько столбцов (список фото): плитка идёт за указателем в обе стороны и встаёт в ячейку, чей центр
 * ближе (`computeGridLayout`); порядок — по строкам слева направо, поэтому стрелки на ручке ←/↑ и →/↓ сдвигают на одно место.
 */

/** Анимация посадки строки на место, мс; затем уходит запрос */
const SETTLE_MS = 160;
/** Возврат строк на прежние места после отмены или отказа, мс */
const RETURN_MS = 220;
/** Если после отправки запроса список так и не заблокировался — вызов был отброшен, откат, мс */
const IGNORED_MS = 400;

function reducedMotion(): boolean {
  return typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

interface Session {
  pointerId: number;
  handle: HTMLButtonElement;
  id: string;
  key: string;
  startY: number;
  startX: number;
  startScroll: number;
  startScrollX: number;
  active: boolean;
  rects: RowRect[];
  gridRects: GridRect[];
  lastClientX: number;
  lastClientY: number;
  layout: DragLayout | null;
}

export function useDragReorder({
  listId,
  ids,
  disabled,
  onReorder,
  grid = false,
}: {
  listId: string;
  /** Перетаскиваемые строки по порядку */
  ids: string[];
  /** Пока идёт запрос или порядок менять нельзя */
  disabled: boolean;
  /** Вызывается один раз за перенос, когда строка встала на новое место */
  onReorder: (next: string[]) => void;
  /** Плитки в несколько столбцов, а не строки в один */
  grid?: boolean;
}) {
  const key = ids.join("\u0000");
  const [drag, setDrag] = useState<DragState | null>(null);
  const [prevDisabled, setPrevDisabled] = useState(disabled);
  const session = useRef<Session | null>(null);
  // Свежие значения для обработчиков и таймеров, которые живут дольше одной отрисовки
  const latest = useRef({ ids, key, disabled, onReorder, listId, drag, grid });
  useEffect(() => {
    latest.current = { ids, key, disabled, onReorder, listId, drag, grid };
  });

  const live = drag !== null && isLive(drag, key, disabled);
  const state = live ? drag : null;

  // Список заблокировали или разблокировали: так хук узнаёт, что запись началась или закончилась отказом
  if (prevDisabled !== disabled) {
    setPrevDisabled(disabled);
    if (state) {
      const next = busyChanged(state, prevDisabled, disabled);
      if (next !== state) setDrag(next);
    }
  }

  const abortSession = useCallback(() => {
    const s = session.current;
    session.current = null;
    if (!s) return;
    try {
      if (s.handle.hasPointerCapture(s.pointerId)) s.handle.releasePointerCapture(s.pointerId);
    } catch {
      // ручки уже нет в документе — захват снят сам
    }
  }, []);

  const measureGrid = useCallback((): GridRect[] | null => {
    const { ids: current, listId: list } = latest.current;
    const tiles = new Map<string, HTMLElement>();
    document.querySelectorAll<HTMLElement>("[data-drag-row]").forEach((element) => {
      if (element.dataset.dragList === list && element.dataset.dragId) tiles.set(element.dataset.dragId, element);
    });
    const rects: GridRect[] = [];
    for (const id of current) {
      const element = tiles.get(id);
      if (!element) return null;
      const box = element.getBoundingClientRect();
      rects.push({ id, left: box.left + window.scrollX, top: box.top + window.scrollY, width: box.width, height: box.height });
    }
    return rects;
  }, []);

  const measure = useCallback((): RowRect[] | null => {
    const { ids: current, listId: list } = latest.current;
    const rows = new Map<string, HTMLElement>();
    document.querySelectorAll<HTMLElement>("[data-drag-row]").forEach((element) => {
      if (element.dataset.dragList === list && element.dataset.dragId) rows.set(element.dataset.dragId, element);
    });
    const rects: RowRect[] = [];
    let previousTop = -Infinity;
    for (const id of current) {
      const element = rows.get(id);
      if (!element) return null;
      const box = element.getBoundingClientRect();
      const top = box.top + window.scrollY;
      // Строки не одним столбцом — расчёт по вертикали не годится
      if (top < previousTop) return null;
      previousTop = top;
      rects.push({ id, top, height: box.height });
    }
    return rects;
  }, []);

  const update = useCallback((clientY: number, clientX: number) => {
    const s = session.current;
    if (!s || !s.active) return;
    s.lastClientY = clientY;
    s.lastClientX = clientX;
    const rawDy = clientY - s.startY + (window.scrollY - s.startScroll);
    const layout = latest.current.grid
      ? computeGridLayout(s.gridRects, s.id, clientX - s.startX + (window.scrollX - s.startScrollX), rawDy)
      : computeLayout(s.rects, s.id, rawDy);
    if (!layout) return;
    s.layout = layout;
    setDrag((current) => (current && current.phase === "dragging" && current.key === s.key ? moveDrag(current, layout) : startDrag(layout, s.key)));
  }, []);

  const cancel = useCallback(() => {
    abortSession();
    setDrag((current) => (current ? cancelDrag(current) : current));
  }, [abortSession]);

  const api = useRef({ update, cancel });
  useEffect(() => {
    api.current = { update, cancel };
  });

  // Пока строка в руке: Escape отменяет, прокрутка пересчитывает положение, выделение текста и курсор — под перенос
  const dragging = state !== null && state.phase === "dragging";
  useEffect(() => {
    if (!dragging) return;
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      api.current.cancel();
    };
    const onScroll = () => {
      const s = session.current;
      if (s?.active) api.current.update(s.lastClientY, s.lastClientX);
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("scroll", onScroll, true);
    const body = document.body;
    const previous = { select: body.style.userSelect, cursor: body.style.cursor };
    body.style.userSelect = "none";
    body.style.cursor = "grabbing";
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("scroll", onScroll, true);
      body.style.userSelect = previous.select;
      body.style.cursor = previous.cursor;
    };
  }, [dragging]);

  // Перенос устарел (сменился состав или список заблокировали) или компонент уходит: указатель отпускаем, записи нет
  useEffect(() => {
    if (!live) abortSession();
  }, [live, abortSession]);
  useEffect(() => abortSession, [abortSession]);

  // Строка села на место — отправляем сохранение, один раз
  const awaitingCommit = state !== null && state.phase === "settling" && state.commit !== null && !state.committed;
  useEffect(() => {
    if (!awaitingCommit) return;
    const timer = window.setTimeout(() => {
      const { drag: current, key: now, disabled: blocked, onReorder: save } = latest.current;
      if (!current) return;
      const fired = fireCommit(current, now, blocked);
      if (fired.state === current) return;
      setDrag(fired.state);
      if (fired.save) save(fired.save);
    }, reducedMotion() ? 0 : SETTLE_MS);
    return () => window.clearTimeout(timer);
  }, [awaitingCommit]);

  // Запрос отправлен, но список так и не заблокировался — вызов отброшен: откат
  const waitingForBusy = state !== null && state.phase === "settling" && state.committed && !state.ending && !state.sawBusy;
  useEffect(() => {
    if (!waitingForBusy) return;
    const timer = window.setTimeout(() => setDrag((current) => (current ? commitIgnored(current) : current)), IGNORED_MS);
    return () => window.clearTimeout(timer);
  }, [waitingForBusy]);

  // Возврат на места закончен — состояние снимается
  const ending = state !== null && state.ending;
  useEffect(() => {
    if (!ending) return;
    const timer = window.setTimeout(() => setDrag(null), reducedMotion() ? 0 : RETURN_MS);
    return () => window.clearTimeout(timer);
  }, [ending]);

  const moved = useCallback((id: string, to: number) => moveTo(ids, ids.indexOf(id), to), [ids]);

  function handleProps(id: string) {
    return {
      disabled,
      onPointerDown(event: PointerEvent<HTMLButtonElement>) {
        if (disabled || event.button !== 0 || !event.isPrimary) return;
        // Незавершённая прежняя сессия (потерянное событие) не должна блокировать новый перенос
        abortSession();
        event.currentTarget.setPointerCapture(event.pointerId);
        session.current = {
          pointerId: event.pointerId,
          handle: event.currentTarget,
          id,
          key,
          startX: event.clientX,
          startY: event.clientY,
          startScroll: window.scrollY,
          startScrollX: window.scrollX,
          active: false,
          rects: [],
          gridRects: [],
          lastClientX: event.clientX,
          lastClientY: event.clientY,
          layout: null,
        };
      },
      onPointerMove(event: PointerEvent<HTMLButtonElement>) {
        const s = session.current;
        if (!s || s.pointerId !== event.pointerId) return;
        if (latest.current.disabled || latest.current.key !== s.key) {
          cancel();
          return;
        }
        if (!s.active) {
          const threshold = event.pointerType === "mouse" ? 4 : 8;
          if (Math.hypot(event.clientX - s.startX, event.clientY - s.startY) < threshold) return;
          if (latest.current.grid) {
            const tiles = measureGrid();
            if (!tiles) {
              abortSession();
              return;
            }
            s.gridRects = tiles;
          } else {
            const rects = measure();
            if (!rects) {
              abortSession();
              return;
            }
            s.rects = rects;
          }
          s.active = true;
        }
        update(event.clientY, event.clientX);
      },
      onPointerUp(event: PointerEvent<HTMLButtonElement>) {
        const s = session.current;
        if (!s || s.pointerId !== event.pointerId) return;
        abortSession();
        // Щелчок без переноса — ничего не происходит
        if (!s.active || !s.layout) return;
        if (latest.current.disabled || latest.current.key !== s.key) {
          cancel();
          return;
        }
        const layout = s.layout;
        setDrag((current) => dropDrag(current && current.key === s.key ? current : startDrag(layout, s.key), layout));
      },
      onPointerCancel() {
        if (session.current?.active) cancel();
        else abortSession();
      },
      onLostPointerCapture() {
        // Захват потерян не нами (мы снимаем его, обнулив сессию): перенос отменяется
        if (session.current?.active) cancel();
        else session.current = null;
      },
      onKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
        const back = event.key === "ArrowUp" || (grid && event.key === "ArrowLeft");
        const forward = event.key === "ArrowDown" || (grid && event.key === "ArrowRight");
        if (disabled || (!back && !forward)) return;
        event.preventDefault();
        const next = moved(id, ids.indexOf(id) + (back ? -1 : 1));
        if (next) onReorder(next);
      },
    };
  }

  /** Атрибуты строки: по ним ручка находит строки списка; сдвиг — пока строка в переносе или на пути к месту */
  function rowProps(id: string): { "data-drag-row": string; "data-drag-id": string; "data-drag-list": string; style?: CSSProperties } {
    const base = { "data-drag-row": "", "data-drag-id": id, "data-drag-list": listId };
    if (!state) return base;
    const y = id === state.id ? state.dy : (state.offsets[id] ?? 0);
    const x = id === state.id ? (state.dx ?? 0) : (state.offsetsX?.[id] ?? 0);
    return { ...base, style: { transform: `translate3d(${x}px, ${y}px, 0)` } };
  }

  /** Вид строки: поднятая — над списком с тенью, остальные плавно сдвигаются (без анимации при reduced motion) */
  function rowClass(id: string): string {
    if (!state) return "";
    if (id === state.id) {
      const base = "relative z-20 rounded-xl bg-card! shadow-xl ring-1 ring-accent/40";
      return state.phase === "dragging" ? `${base} cursor-grabbing` : `${base} transition-transform duration-150 ease-out motion-reduce:transition-none`;
    }
    return "transition-transform duration-200 ease-out motion-reduce:transition-none";
  }

  return { dragging, handleProps, rowProps, rowClass };
}

/** Ручка перетаскивания слева: мышь и палец — тянуть, клавиатура — стрелки вверх и вниз */
export function DragHandle({
  label,
  props,
  id,
  grid = false,
}: {
  label: string;
  props: ReturnType<ReturnType<typeof useDragReorder>["handleProps"]>;
  id?: string;
  /** Ручка плитки в сетке: порядок и стрелками влево / вправо */
  grid?: boolean;
}) {
  return (
    <button
      id={id}
      type="button"
      aria-label={`Перетащить: ${label}. ${grid ? "Стрелки на ручке сдвигают на одно место" : "Стрелки вверх и вниз на ручке меняют порядок"}`}
      title="Потяните, чтобы изменить порядок"
      className="inline-flex h-9 w-7 shrink-0 cursor-grab touch-none select-none items-center justify-center rounded-lg text-black/40 transition hover:bg-accent-soft/60 hover:text-black/70 active:cursor-grabbing disabled:cursor-default disabled:opacity-30 disabled:hover:bg-transparent"
      {...props}
    >
      <svg aria-hidden="true" viewBox="0 0 12 18" fill="currentColor" className="h-4 w-3">
        <circle cx="3" cy="3" r="1.4" />
        <circle cx="9" cy="3" r="1.4" />
        <circle cx="3" cy="9" r="1.4" />
        <circle cx="9" cy="9" r="1.4" />
        <circle cx="3" cy="15" r="1.4" />
        <circle cx="9" cy="15" r="1.4" />
      </svg>
    </button>
  );
}

/** Место ручки в строке без порядка (скрытая расширенная, скрытая в категории): ровное выравнивание */
export function HandleSpacer() {
  return <span aria-hidden="true" className="inline-block h-9 w-7 shrink-0" />;
}

export interface MenuItem {
  label: string;
  /** Ссылка — переход в редактор и т. п.; без неё — действие `onSelect` */
  href?: string;
  onSelect?: () => void;
  /** Пункт виден, но недоступен (aria-disabled, остаётся в обходе стрелками); причину показывает `hint` */
  disabled?: boolean;
  /** Пояснение под пунктом: видимый текст, он же описание пункта для чтения с экрана */
  hint?: string;
}

/**
 * Меню строки «⋮»: кнопка с aria-haspopup / aria-expanded / aria-controls, пункты role="menuitem". Enter,
 * пробел и стрелка вниз открывают меню с фокусом на первом пункте; стрелки, Home и End ходят по пунктам;
 * Escape закрывает и возвращает фокус на кнопку; Tab и щелчок вне меню закрывают.
 */
export function RowMenu({
  buttonId,
  label,
  items,
  icon = "⋮",
  compact = false,
}: {
  buttonId: string;
  label: string;
  items: MenuItem[];
  /** Значок кнопки: «⋮» в строках списка, «⋯» на плитках фото */
  icon?: string;
  compact?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const menuId = useId();
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    root.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
    const outside = (event: globalThis.PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [open]);

  function close(refocus: boolean) {
    setOpen(false);
    if (refocus) requestAnimationFrame(() => document.getElementById(buttonId)?.focus());
  }

  function keys(event: KeyboardEvent<HTMLDivElement>) {
    const entries = [...(root.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])];
    const at = entries.indexOf(document.activeElement as HTMLElement);
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      close(true);
    } else if (event.key === "Tab") {
      setOpen(false);
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp" || event.key === "Home" || event.key === "End") {
      event.preventDefault();
      const next = event.key === "Home" ? 0 : event.key === "End" ? entries.length - 1 : (at + (event.key === "ArrowDown" ? 1 : -1) + entries.length) % entries.length;
      entries[next]?.focus();
    }
  }

  const itemClass = "block w-full rounded-lg px-3 py-2 text-left text-sm hover:bg-accent-soft focus:bg-accent-soft focus:outline-none";
  return (
    <div ref={root} className="relative" onKeyDown={keys}>
      <button
        id={buttonId}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        aria-label={`Действия: ${label}`}
        onClick={() => setOpen((value) => !value)}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown" && !open) {
            event.preventDefault();
            setOpen(true);
          }
        }}
        className={`inline-flex ${compact ? "h-8 w-8" : "h-9 w-9"} items-center justify-center rounded-lg border border-black/10 text-lg leading-none transition hover:bg-accent-soft/60`}
      >
        <span aria-hidden="true">{icon}</span>
      </button>
      {open && (
        <div id={menuId} role="menu" aria-label={`Действия: ${label}`} className="absolute right-0 top-full z-30 mt-1 min-w-52 rounded-xl border border-black/10 bg-card p-1 shadow-lg">
          {items.map((item, index) =>
            item.disabled ? (
              <div key={item.label}>
                <button
                  type="button"
                  role="menuitem"
                  tabIndex={-1}
                  aria-disabled="true"
                  aria-describedby={item.hint ? `${menuId}-hint-${index}` : undefined}
                  className={`${itemClass} cursor-not-allowed opacity-50`}
                >
                  {item.label}
                </button>
                {item.hint && (
                  <p id={`${menuId}-hint-${index}`} className="px-3 pb-2 text-xs opacity-70">
                    {item.hint}
                  </p>
                )}
              </div>
            ) : item.href ? (
              <Link key={item.label} role="menuitem" tabIndex={-1} href={item.href} className={itemClass}>
                {item.label}
              </Link>
            ) : (
              <button
                key={item.label}
                type="button"
                role="menuitem"
                tabIndex={-1}
                onClick={() => {
                  close(false);
                  item.onSelect?.();
                }}
                className={itemClass}
              >
                {item.label}
              </button>
            )
          )}
        </div>
      )}
    </div>
  );
}

/** Подпись-строка для чекбокса «Показывать …» с достаточной зоной нажатия */
export function CheckLabel({ children }: { children: ReactNode }) {
  return <span className="select-none text-sm">{children}</span>;
}
