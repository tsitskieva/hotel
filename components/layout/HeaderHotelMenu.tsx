"use client";

import { useEffect, useId, useRef, useState } from "react";
import type { AvailableSection } from "@/lib/siteSections";

/** Пункт верхнего уровня шапки: активен на своём разделе и его вложенных адресах */
export const topLinkClass = (active: boolean) =>
  `whitespace-nowrap transition hover:text-accent ${
    active ? "text-accent opacity-100 underline underline-offset-8 decoration-2" : "opacity-80 hover:opacity-100"
  }`;

/** Стрелка раскрытия: поворачивается, пока группа открыта */
export function ChevronIcon({ open, className = "h-4 w-4" }: { open: boolean; className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
      className={`${className} shrink-0 transition-transform motion-reduce:transition-none ${open ? "rotate-180" : ""}`}
    >
      <path d="M6 9l6 6 6-6" />
    </svg>
  );
}

/**
 * Группа «Отель ⌄» в полной шапке — обычный раскрывающийся список ссылок (кнопка с aria-expanded
 * и список под ней), а не role="menu": по ссылкам ходят обычным Tab. Открывается и закрывается
 * нажатием, закрывается по Esc (фокус — обратно на кнопку), нажатием вне группы, уходом фокуса из
 * неё и переходом по ссылке. Ловушки фокуса нет. Сама группа — не страница: активна, когда открыт
 * один из её разделов.
 */
export function HeaderHotelMenu({
  label,
  sections,
  isActive,
}: {
  label: string;
  sections: AvailableSection[];
  isActive: (path: string) => boolean;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const listId = useId();
  const groupActive = sections.some((section) => isActive(section.path));

  useEffect(() => {
    if (!open) return;
    function onPointerDown(e: PointerEvent) {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    }
    function onKeyDown(e: KeyboardEvent) {
      if (e.key !== "Escape") return;
      setOpen(false);
      buttonRef.current?.focus();
    }
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  return (
    <div
      ref={rootRef}
      className="relative"
      // Фокус ушёл за пределы группы (Tab дальше по шапке) — список закрывается
      onBlur={(e) => {
        if (!rootRef.current?.contains(e.relatedTarget as Node | null)) setOpen(false);
      }}
    >
      <button
        ref={buttonRef}
        type="button"
        aria-expanded={open}
        aria-controls={listId}
        onClick={() => setOpen((current) => !current)}
        className={`flex items-center gap-1 ${topLinkClass(groupActive)}`}
      >
        {label}
        {groupActive && <span className="sr-only"> (текущий раздел)</span>}
        <ChevronIcon open={open} />
      </button>

      {/* Список сплошной светлый: стеклянный фрейм шапки под ним может стоять над фото */}
      <ul
        id={listId}
        hidden={!open}
        className="absolute left-1/2 top-full z-10 mt-4 w-max min-w-48 -translate-x-1/2 rounded-2xl border border-black/8 bg-card p-1.5 text-foreground shadow-xl"
      >
        {sections.map((section) => {
          const active = isActive(section.path);
          return (
            <li key={section.key}>
              <a
                href={section.path}
                onClick={() => setOpen(false)}
                aria-current={active ? "page" : undefined}
                className={`flex min-h-11 items-center rounded-xl px-3 text-sm whitespace-nowrap transition focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent ${
                  active ? "bg-accent-soft/60 font-medium" : "hover:bg-accent-soft/35"
                }`}
              >
                {section.label}
              </a>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
