"use client";

import type { LeisureCategoryKey } from "@/types/leisure";

/**
 * Фильтр категорий: «Все» и фиксированные категории. Кнопки с `aria-pressed`, не вкладки: список под ними один и тот же,
 * меняется только состав. На телефоне — одна горизонтально прокручиваемая строка внутри своего контейнера (страница вбок не
 * едет), с md — перенос строк.
 */
export function LeisureChips({
  categories,
  selected,
  allLabel,
  ariaLabel,
  onSelect,
}: {
  categories: { key: LeisureCategoryKey; label: string }[];
  /** null — «Все» */
  selected: LeisureCategoryKey | null;
  allLabel: string;
  ariaLabel: string;
  onSelect: (key: LeisureCategoryKey | null) => void;
}) {
  const chip = (active: boolean) =>
    `inline-flex min-h-11 shrink-0 cursor-pointer items-center rounded-full border px-5 text-sm font-medium transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${
      active ? "border-accent-deep bg-accent-deep text-background" : "border-foreground/15 bg-card text-foreground hover:border-accent/50 hover:bg-accent-soft/50"
    }`;

  return (
    <div
      role="group"
      aria-label={ariaLabel}
      className="-mx-6 flex gap-2 overflow-x-auto px-6 pb-1 [scrollbar-width:none] md:mx-0 md:flex-wrap md:overflow-visible md:px-0 [&::-webkit-scrollbar]:hidden"
    >
      <button type="button" aria-pressed={selected === null} onClick={() => onSelect(null)} className={chip(selected === null)}>
        {allLabel}
      </button>
      {categories.map((category) => (
        <button key={category.key} type="button" aria-pressed={selected === category.key} onClick={() => onSelect(category.key)} className={chip(selected === category.key)}>
          {category.label}
        </button>
      ))}
    </div>
  );
}
