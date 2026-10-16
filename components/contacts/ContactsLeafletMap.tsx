"use client";

import { useEffect, useRef } from "react";
import { createYandexMap, hotelMarker, watchMapSize, type TileStatus } from "@/components/map/yandexLeaflet";

export interface ContactsLeafletMapProps {
  apiKey: string;
  center: { lat: number; lng: number };
  zoom: number;
  markerLabel: string;
  ariaLabel: string;
  /** Тайлы не загрузились совсем (частичный сбой не в счёт) — родитель убирает карту */
  onTileStatus: (status: TileStatus) => void;
}

/**
 * Карта страницы контактов: та же основа, что у главной (components/map/yandexLeaflet.ts), но посреди
 * прокручиваемой страницы — на сенсорном экране карта не перехватывает прокрутку одним пальцем
 * (`pageScroll`) — и с отчётом о загрузке тайлов. Только клиент: подключается динамическим импортом из
 * ContactsMap.
 */
export default function ContactsLeafletMap({ apiKey, center, zoom, markerLabel, ariaLabel, onTileStatus }: ContactsLeafletMapProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const statusRef = useRef(onTileStatus);
  useEffect(() => {
    statusRef.current = onTileStatus;
  });

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const point = { lat: center.lat, lng: center.lng };
    const map = createYandexMap(container, {
      apiKey,
      center: point,
      zoom,
      pageScroll: true,
      onTileStatus: (status) => statusRef.current(status),
    });
    hotelMarker(point, markerLabel).addTo(map);
    const stopWatching = watchMapSize(map, container);
    return () => {
      stopWatching();
      map.remove();
    };
  }, [apiKey, center.lat, center.lng, zoom, markerLabel]);

  return (
    <div
      ref={containerRef}
      role="region"
      aria-label={ariaLabel}
      /* leaflet.css подключается вне слоёв и перебивает утилиты Tailwind по тем же свойствам
         (фон, шрифт, outline-offset), поэтому им нужен «!» */
      className="@container absolute inset-0 rounded-[inherit] bg-transparent! [font-family:inherit]! focus-visible:outline-2 focus-visible:-outline-offset-4! focus-visible:outline-accent"
    />
  );
}
