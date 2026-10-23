"use client";

import { useEffect, useRef } from "react";
import { createYandexMap, hotelMarker, watchMapSize, type TileStatus } from "@/components/map/yandexLeaflet";

export interface LocationLeafletMapProps {
  apiKey: string;
  center: { lat: number; lng: number };
  zoom: number;
  /** Подпись метки отеля */
  markerLabel: string;
  /** Имя карты для скринридера: контейнер карты — одна остановка Tab, стрелки двигают карту */
  ariaLabel: string;
  /** Необязательно: итог загрузки тайлов (полный отказ — `unavailable`); главная его не использует */
  onTileStatus?: (status: TileStatus) => void;
}

/**
 * Карта блока «Расположение» на Leaflet с тайлами Яндекса. Только клиент: Leaflet обращается
 * к window при импорте, поэтому модуль подключается через next/dynamic без SSR. Точка — сохранённая
 * точка отеля (контакты отеля в базе), масштаб — siteConfig.location.mapZoom.
 */
export default function LocationLeafletMap({ apiKey, center, zoom, markerLabel, ariaLabel, onTileStatus }: LocationLeafletMapProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const watchTiles = Boolean(onTileStatus);
  const statusRef = useRef(onTileStatus);
  useEffect(() => {
    statusRef.current = onTileStatus;
  });

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    // Тайлы, кнопки, логотип и атрибуция — общая основа карт сайта (components/map/yandexLeaflet.ts)
    const point = { lat: center.lat, lng: center.lng };
    const map = createYandexMap(container, {
      apiKey,
      center: point,
      zoom,
      onTileStatus: watchTiles ? (status) => statusRef.current?.(status) : undefined,
    });
    hotelMarker(point, markerLabel).addTo(map);
    // Высоту обёртки задаёт сетка блока (высота текстовой колонки на десктопе)
    const stopWatching = watchMapSize(map, container);

    return () => {
      stopWatching();
      map.remove();
    };
  }, [apiKey, center.lat, center.lng, zoom, markerLabel, watchTiles]);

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
