"use client";

import type { SVGProps } from "react";
import { siteConfig } from "@/config/site.config";
import type { CatalogView } from "@/lib/roomsCatalogView";

const icon: SVGProps<SVGSVGElement> = {
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.5,
  strokeLinecap: "round",
  strokeLinejoin: "round",
  "aria-hidden": true,
};

/** Список — три широкие полосы */
export function ListViewIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg {...icon} {...props}>
      <rect x="3.5" y="4.5" width="17" height="4" rx="1" />
      <rect x="3.5" y="10" width="17" height="4" rx="1" />
      <rect x="3.5" y="15.5" width="17" height="4" rx="1" />
    </svg>
  );
}

/** Сетка — четыре плитки 2×2 */
export function GridViewIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg {...icon} {...props}>
      <rect x="4" y="4" width="7" height="7" rx="1.2" />
      <rect x="13" y="4" width="7" height="7" rx="1.2" />
      <rect x="4" y="13" width="7" height="7" rx="1.2" />
      <rect x="13" y="13" width="7" height="7" rx="1.2" />
    </svg>
  );
}

/**
 * «Список / Сетка» рядом с сортировкой, вне панели фильтров. Две кнопки-переключателя в группе:
 * выбранная видна заливкой, рамкой и `aria-pressed`; названия — в доступном имени и подсказке
 * (значки без подписей — места рядом с сортировкой мало). Кнопки не отправляют форму, страница не
 * перезагружается: меняется только вид, а даты, фильтры, сортировка и подборка остаются.
 *
 * Показывается только от lg (там же, где работает сетка); ниже — скрыт CSS-ом, а не условием в
 * разметке, поэтому узкая ширина выбор гостя не стирает.
 */
export function RoomsViewSwitch({ value, onChange }: { value: CatalogView; onChange: (view: CatalogView) => void }) {
  const texts = siteConfig.roomsPage.catalog;
  const items: { view: CatalogView; label: string; Icon: typeof ListViewIcon }[] = [
    { view: "list", label: texts.viewList, Icon: ListViewIcon },
    { view: "grid", label: texts.viewGrid, Icon: GridViewIcon },
  ];

  return (
    <div role="group" aria-label={texts.viewLabel} className="hidden h-11 shrink-0 items-center gap-0.5 rounded-xl border border-black/12 bg-card p-0.5 lg:inline-flex">
      {items.map(({ view, label, Icon }) => {
        const selected = value === view;
        return (
          <button
            key={view}
            type="button"
            aria-pressed={selected}
            aria-label={label}
            title={label}
            onClick={() => onChange(view)}
            className={`inline-flex h-full w-10 items-center justify-center rounded-[10px] transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${
              selected ? "bg-accent-soft text-accent-deep ring-1 ring-accent/50" : "text-foreground/65 hover:bg-accent-soft/50 hover:text-foreground"
            }`}
          >
            <Icon className="h-5 w-5" />
          </button>
        );
      })}
    </div>
  );
}
