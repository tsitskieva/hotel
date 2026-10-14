"use client";

import Link from "next/link";
import { moveTo } from "@/lib/reorderList";
import { useCallback, useEffect, useId, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";

/**
 * Перетаскивание порядка и меню строки для экрана «Страница „Услуги“» (частичный UX-этап, 14 октября).
 * Библиотек перетаскивания в проекте нет и добавлять их ради одного экрана не стали: порядок меняется за
 * ручку-«хваталку» указателем (мышь, палец, перо — pointer events с захватом, `touch-action: none` только у
 * самой ручки, прокрутка страницы остаётся свободной) и с клавиатуры стрелками на ручке. Запрос уходит один
 * раз — при отпускании, а не на каждом движении. Перетаскивание меняет порядок только внутри своего списка
 * (`listId`); публикацию, представление и категорию не трогает. Кнопки ↑/↓ — равноправная альтернатива.
 */

export function useDragReorder({
  listId,
  ids,
  disabled,
  onReorder,
}: {
  listId: string;
  /** Перетаскиваемые строки по порядку */
  ids: string[];
  /** Пока идёт запрос или порядок менять нельзя */
  disabled: boolean;
  onReorder: (next: string[]) => void;
}) {
  const [drag, setDrag] = useState<{ id: string; over: string | null } | null>(null);

  const moved = useCallback((id: string, to: number) => moveTo(ids, ids.indexOf(id), to), [ids]);

  /** Какая строка этого списка под указателем */
  function rowUnder(x: number, y: number): string | null {
    for (const element of document.elementsFromPoint(x, y)) {
      const row = element instanceof HTMLElement ? element.closest<HTMLElement>("[data-drag-row]") : null;
      if (row && row.dataset.dragList === listId) return row.dataset.dragId ?? null;
    }
    return null;
  }

  function handleProps(id: string) {
    return {
      disabled,
      onPointerDown(event: PointerEvent<HTMLButtonElement>) {
        if (disabled || event.button !== 0) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        setDrag({ id, over: null });
      },
      onPointerMove(event: PointerEvent<HTMLButtonElement>) {
        if (!drag || drag.id !== id) return;
        const over = rowUnder(event.clientX, event.clientY);
        if (over !== drag.over) setDrag({ id, over });
      },
      onPointerUp(event: PointerEvent<HTMLButtonElement>) {
        if (!drag || drag.id !== id) return;
        event.currentTarget.releasePointerCapture(event.pointerId);
        const over = drag.over ?? rowUnder(event.clientX, event.clientY);
        setDrag(null);
        if (!over || over === id) return;
        const next = moved(id, ids.indexOf(over));
        if (next) onReorder(next);
      },
      onPointerCancel() {
        setDrag(null);
      },
      onKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
        if (disabled || (event.key !== "ArrowUp" && event.key !== "ArrowDown")) return;
        event.preventDefault();
        const next = moved(id, ids.indexOf(id) + (event.key === "ArrowUp" ? -1 : 1));
        if (next) onReorder(next);
      },
    };
  }

  /** Атрибуты строки: по ним ручка находит строку под указателем */
  function rowProps(id: string) {
    return { "data-drag-row": "", "data-drag-id": id, "data-drag-list": listId };
  }

  /** Подсветка при перетаскивании: поднятая строка бледнеет, у целевой — линия там, куда встанет поднятая */
  function rowClass(id: string): string {
    if (!drag) return "";
    if (drag.id === id) return "opacity-50";
    if (drag.over === id) return ids.indexOf(drag.id) < ids.indexOf(id) ? "shadow-[inset_0_-2px_0_var(--accent)]" : "shadow-[inset_0_2px_0_var(--accent)]";
    return "";
  }

  return { dragging: drag !== null, handleProps, rowProps, rowClass };
}

/** Ручка перетаскивания слева: мышь и палец — тянуть, клавиатура — стрелки вверх и вниз */
export function DragHandle({ label, props }: { label: string; props: ReturnType<ReturnType<typeof useDragReorder>["handleProps"]> }) {
  return (
    <button
      type="button"
      aria-label={`Перетащить: ${label}. Стрелки вверх и вниз на ручке меняют порядок`}
      title="Потяните, чтобы изменить порядок"
      className="inline-flex h-9 w-7 shrink-0 cursor-grab touch-none items-center justify-center rounded-lg text-black/40 transition hover:bg-accent-soft/60 hover:text-black/70 active:cursor-grabbing disabled:cursor-default disabled:opacity-30 disabled:hover:bg-transparent"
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
}

/**
 * Меню строки «⋮»: кнопка с aria-haspopup / aria-expanded / aria-controls, пункты role="menuitem". Enter,
 * пробел и стрелка вниз открывают меню с фокусом на первом пункте; стрелки, Home и End ходят по пунктам;
 * Escape закрывает и возвращает фокус на кнопку; Tab и щелчок вне меню закрывают.
 */
export function RowMenu({ buttonId, label, items }: { buttonId: string; label: string; items: MenuItem[] }) {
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
        className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-black/10 text-lg leading-none transition hover:bg-accent-soft/60"
      >
        <span aria-hidden="true">⋮</span>
      </button>
      {open && (
        <div id={menuId} role="menu" aria-label={`Действия: ${label}`} className="absolute right-0 top-full z-30 mt-1 min-w-52 rounded-xl border border-black/10 bg-card p-1 shadow-lg">
          {items.map((item) =>
            item.href ? (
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
