"use client";

import type { MouseEvent } from "react";
import { RouteIcon } from "@/components/contacts/ContactsIcons";
import { useContactsMapState } from "@/components/contacts/ContactsMapState";
import { Button } from "@/components/ui/Button";
import { CONTACT_LABELS } from "@/lib/contactsLabels";

/** Идентификатор блока карты на странице: сюда ведёт «Показать на карте ↓» */
export const CONTACTS_MAP_ID = "contacts-map";

const mapLinkClass =
  "inline-flex min-h-10 items-center gap-1 rounded-md text-sm text-foreground/70 underline underline-offset-4 transition hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";

/**
 * Действия под адресом в карточке «Адрес и соцсети», рядом, с естественным переносом при нехватке ширины:
 * «Построить маршрут» — компактная вторичная кнопка с иконкой маршрута (внешняя ссылка на карточку отеля в Яндекс Картах
 * или на его точку, `routeUrl`, в новой вкладке); «Показать на карте ↓» — менее заметная текстовая ссылка.
 *
 * «Показать на карте» — плавная прокрутка к карте с учётом закреплённой шапки (глобальный `scroll-padding-top` у html), а при
 * `prefers-reduced-motion` — мгновенная; без JS это обычный якорь на блок карты. Ссылка есть, только пока есть карта: нет
 * точки или ключа тайлов — сервер её не выводит (`hasMap`); карта не загрузилась — ссылка не ведёт в пустое место и пропадает.
 * Нет ни карточки, ни точки — нет и маршрута. Нет ни одного действия — ничего не выводится.
 */
export function AddressActions({
  hasMap,
  routeUrl,
  className = "",
}: {
  hasMap: boolean;
  routeUrl: string | null;
  className?: string;
}) {
  const { failed } = useContactsMapState();
  const showMap = hasMap && !failed;
  if (!showMap && !routeUrl) return null;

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
    <div className={`flex flex-wrap items-center gap-x-4 gap-y-1 ${className}`}>
      {routeUrl && (
        <Button href={routeUrl} target="_blank" rel="noopener noreferrer" variant="outline" size="sm" data-route>
          <RouteIcon className="h-4 w-4" />
          {CONTACT_LABELS.buildRoute}
          <span className="sr-only"> (откроется в новой вкладке)</span>
        </Button>
      )}
      {showMap && (
        <a href={`#${CONTACTS_MAP_ID}`} onClick={scrollToMap} className={mapLinkClass}>
          {CONTACT_LABELS.showOnMap} <span aria-hidden>↓</span>
        </a>
      )}
    </div>
  );
}
