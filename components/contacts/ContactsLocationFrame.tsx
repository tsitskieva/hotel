"use client";

import type { ReactNode } from "react";
import { CONTACTS_MAP_ID } from "@/components/contacts/AddressMapLink";
import { ContactsMap } from "@/components/contacts/ContactsMap";
import { useContactsMapState } from "@/components/contacts/ContactsMapState";

interface MapConfig {
  apiKey: string;
  center: { lat: number; lng: number };
  zoom: number;
  markerLabel: string;
  ariaLabel: string;
}

/**
 * Раскладка блока расположения: карта слева, текст справа (с lg); ниже — карта сверху, потом текст. Сообщает
 * общему состоянию страницы (ContactsMapState), что карта недоступна: пока она есть, колонка карты на месте; не загрузилась — колонки нет, текст
 * (адрес и маршрут) занимает ширину, над ним одна строка о причине. Без точки или ключа тайлов карты нет с
 * самого начала и строки тоже нет: это не сбой. Сам текст приходит готовым (серверный компонент).
 */
export function ContactsLocationFrame({ map, children }: { map: MapConfig | null; children: ReactNode }) {
  // «Не загрузилась» — общее для страницы: карточка адреса вверху тоже перестаёт вести к карте
  const { failed, markFailed: onUnavailable } = useContactsMapState();
  const showMap = map !== null && !failed;

  return (
    <div className={`grid gap-x-10 gap-y-6 ${showMap ? "lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] lg:items-stretch" : ""}`}>
      {showMap && (
        /* aspect-ratio и min-height спорят друг с другом, как у карты главной: min-w-0 и max-w-full не дают карте
           выйти за колонку, пропорция 4:3 ведущая, min-height — пол высоты на узких экранах */
        <div
          id={CONTACTS_MAP_ID}
          className="relative min-w-0 max-w-full scroll-mt-4 overflow-hidden rounded-[28px] bg-accent-soft/30 aspect-[4/3] min-h-[260px] lg:aspect-auto lg:min-h-[380px]"
        >
          <ContactsMap {...map} onUnavailable={onUnavailable} />
        </div>
      )}
      <div className={`min-w-0 ${showMap ? "lg:self-center" : "max-w-xl"}`}>
        {failed && (
          <p role="status" className="mb-4 text-sm text-foreground/70">
            Карта сейчас не загрузилась — адрес и ссылка на маршрут ниже.
          </p>
        )}
        {children}
      </div>
    </div>
  );
}
