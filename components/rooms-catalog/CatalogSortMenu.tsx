"use client";

import { useEffect, useId, useRef, useState } from "react";
import { siteConfig } from "@/config/site.config";
import { CheckIcon, ChevronDownIcon, SortIcon } from "@/components/rooms-catalog/CatalogIcons";
import { CATALOG_SORTS, type CatalogSort } from "@/lib/roomsCatalog";

/**
 * Сортировка каталога: кнопка «Сортировка: Рекомендуемые ⌄» и своя небольшая панель вместо
 * системного списка (его вид зависит от браузера и ОС). Выбор применяется сразу.
 *
 * Панель немодальная на любой ширине: закрывают выбор варианта, клик вне неё, Escape и Tab.
 * Клавиатура — как у меню: стрелки, Home / End, Enter / пробел выбирают; при открытии фокус на
 * выбранном варианте, после выбора и Escape — снова на кнопке.
 *
 * Уже 640 px подпись «Сортировка:» видна только скринридеру — её место занимает значок, чтобы
 * кнопка помещалась в одну строку с «Фильтрами» и на 320 px; уже 360 px нет и значка.
 */
export function CatalogSortMenu({ value, onChange }: { value: CatalogSort; onChange: (sort: CatalogSort) => void }) {
  const texts = siteConfig.roomsPage.catalog;
  const [open, setOpen] = useState(false);
  const wrapperRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const optionRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const menuId = useId();

  useEffect(() => {
    if (!open) return;
    optionRefs.current[CATALOG_SORTS.indexOf(value)]?.focus({ preventScroll: true });

    function onPointerDown(event: PointerEvent) {
      if (wrapperRef.current && !wrapperRef.current.contains(event.target as Node)) setOpen(false);
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      setOpen(false);
      triggerRef.current?.focus({ preventScroll: true });
    }
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open, value]);

  function choose(sort: CatalogSort) {
    onChange(sort);
    setOpen(false);
    triggerRef.current?.focus({ preventScroll: true });
  }

  function onMenuKeyDown(event: React.KeyboardEvent) {
    const options = optionRefs.current;
    const current = options.findIndex((option) => option === document.activeElement);
    const last = CATALOG_SORTS.length - 1;
    const target =
      event.key === "ArrowDown" ? (current >= last ? 0 : current + 1)
      : event.key === "ArrowUp" ? (current <= 0 ? last : current - 1)
      : event.key === "Home" ? 0
      : event.key === "End" ? last
      : null;
    if (target !== null) {
      event.preventDefault();
      options[target]?.focus();
    } else if (event.key === "Tab") {
      setOpen(false);
    }
  }

  return (
    <div ref={wrapperRef} className="relative min-w-0 max-w-full">
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onClick={() => setOpen((current) => !current)}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            setOpen(true);
          }
        }}
        className={`inline-flex h-11 max-w-full items-center gap-2 rounded-xl border bg-card px-3 text-sm transition max-[359px]:gap-1.5 max-[359px]:px-2.5
          focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent sm:px-4 ${
            open ? "border-accent/50" : "border-black/12 hover:border-accent/40"
          }`}
      >
        <SortIcon className="h-4 w-4 shrink-0 text-foreground/60 max-[359px]:hidden sm:hidden" />
        <span className="hidden shrink-0 text-foreground/60 sm:inline">{texts.sortLabel}:</span>
        <span className="sr-only sm:hidden">{texts.sortLabel}: </span>
        <span className="min-w-0 truncate font-medium">{texts.sortOptions[value]}</span>
        <ChevronDownIcon
          className={`h-4 w-4 shrink-0 text-foreground/70 transition-transform max-[359px]:h-3.5 max-[359px]:w-3.5 ${open ? "rotate-180" : ""}`}
        />
      </button>

      {open && (
        <div
          id={menuId}
          role="menu"
          aria-label={texts.sortLabel}
          onKeyDown={onMenuKeyDown}
          className="absolute right-0 top-full z-30 mt-2 w-56 max-w-[calc(100vw-3rem)] rounded-2xl border border-black/8 bg-card p-1.5 shadow-xl"
        >
          {CATALOG_SORTS.map((option, index) => {
            const selected = option === value;
            return (
              <button
                key={option}
                ref={(element) => {
                  optionRefs.current[index] = element;
                }}
                type="button"
                role="menuitemradio"
                aria-checked={selected}
                tabIndex={selected ? 0 : -1}
                onClick={() => choose(option)}
                className={`flex min-h-11 w-full items-center justify-between gap-3 rounded-xl px-3 text-left text-sm transition
                  focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent ${
                    selected ? "bg-accent-soft/60 font-medium" : "hover:bg-accent-soft/35"
                  }`}
              >
                <span>{texts.sortOptions[option]}</span>
                {selected && <CheckIcon className="h-4 w-4 shrink-0 text-accent-deep" />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
