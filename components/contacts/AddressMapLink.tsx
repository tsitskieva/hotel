"use client";

import type { MouseEvent } from "react";
import { useContactsMapState } from "@/components/contacts/ContactsMapState";

/** Идентификатор блока карты на странице: сюда ведёт «Показать на карте ↓» */
export const CONTACTS_MAP_ID = "contacts-map";

const linkClass =
  "mt-2 inline-flex min-h-8 items-center gap-1 rounded-md text-sm text-accent-deep underline underline-offset-4 transition hover:text-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";

/**
 * Небольшая ссылка под адресом в карточке: «Показать на карте ↓» — плавная прокрутка к карте с учётом фиксированной шапки
 * (глобальный `scroll-padding-top` у html), а при `prefers-reduced-motion` — мгновенная. Без JS это обычный якорь на блок
 * карты. Ссылка есть, только пока есть карта: нет точки или ключа тайлов — сервер её не выводит (`hasMap`); карта не
 * загрузилась — ссылка не оставляет действия, ведущего в пустое место, и уступает место внешнему маршруту (если его можно
 * построить); нет и его — ничего.
 */
export function AddressMapLink({ hasMap, routeUrl, routeLabel }: { hasMap: boolean; routeUrl: string | null; routeLabel: string }) {
  const { failed } = useContactsMapState();

  if (hasMap && !failed) {
    const scrollToMap = (event: MouseEvent<HTMLAnchorElement>) => {
      const target = document.getElementById(CONTACTS_MAP_ID);
      if (!target) return;
      event.preventDefault();
      const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      target.scrollIntoView({ behavior: reduced ? "instant" : "smooth", block: "start" });
      // Фокус — на карту (если она уже загрузилась): клавиатурный пользователь оказывается там, куда его привела ссылка
      target.querySelector<HTMLElement>('[role="region"]')?.focus({ preventScroll: true });
    };
    return (
      <a href={`#${CONTACTS_MAP_ID}`} onClick={scrollToMap} className={linkClass}>
        Показать на карте <span aria-hidden>↓</span>
      </a>
    );
  }

  if (routeUrl) {
    return (
      <a href={routeUrl} target="_blank" rel="noopener noreferrer" className={linkClass}>
        {routeLabel} <span aria-hidden>↗</span>
        <span className="sr-only"> (откроется в новой вкладке)</span>
      </a>
    );
  }
  return null;
}
