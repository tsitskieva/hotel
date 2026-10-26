import type { ReactNode } from "react";

/**
 * Факты плашки PageHero — компактные стеклянные бейджи (иконка и название), каждый шириной по своему содержимому. До md —
 * вертикальный список слева, с md до lg — ряд с переносом под текстом, с lg — вертикальный список справа под крошками, по
 * правому краю. Не интерактивны: без ссылок, hover и фокуса. Передаётся в `aside` у PageHero.
 */
export function PageHeroBadges({ items }: { items: { key: string; icon: ReactNode; title: string }[] }) {
  return (
    <ul className="flex flex-col items-start gap-2 md:flex-row md:flex-wrap md:gap-3 lg:flex-col lg:items-end lg:gap-2.5">
      {items.map((item) => (
        <li key={item.key} className="page-hero-glass flex w-fit max-w-full items-center gap-3 rounded-2xl px-3.5 py-2.5">
          <span className="shrink-0 text-white [&>svg]:h-5 [&>svg]:w-5">{item.icon}</span>
          <span className="min-w-0 text-[0.9375rem] font-semibold leading-snug">{item.title}</span>
        </li>
      ))}
    </ul>
  );
}
