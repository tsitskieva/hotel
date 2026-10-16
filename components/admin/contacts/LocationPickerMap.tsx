"use client";

import { useEffect, useRef } from "react";
import type L from "leaflet";
import { createYandexMap, hotelMarker, watchMapSize, type MapPoint } from "@/components/map/yandexLeaflet";

/** Масштаб выбора точки: ближе, чем на главной, — видно отдельные дома */
const PICK_ZOOM = 17;
/**
 * Вид карты, пока у отеля нет точки: вся европейская часть России. Это только начальный вид
 * карты для выбора, не данные отеля — точкой он не становится, пока владелец её не поставит.
 */
const NO_POINT_VIEW = { center: { lat: 55.75, lng: 37.62 }, zoom: 5 };

/** Координаты с точностью около 10 см — больше для дома не нужно */
const round = (value: number) => Math.round(value * 1e6) / 1e6;

export interface LocationPickerApi {
  /** Центр карты сейчас — для «Поставить точку в центр карты» */
  center(): MapPoint;
  /** Показать точку в центре карты */
  show(point: MapPoint): void;
}

export interface LocationPickerMapProps {
  apiKey: string;
  /** Показанная точка — на ней метка отеля; null — точки нет */
  point: MapPoint | null;
  /** Режим изменения: клик по карте ставит метку. Выключен — карта только для просмотра и масштабирования */
  interactive: boolean;
  markerLabel: string;
  ariaLabel: string;
  /** Владелец нажал на карте место */
  onPick: (point: MapPoint) => void;
  onReady: (api: LocationPickerApi) => void;
  /**
   * Начальный вид, пока точки нет (по умолчанию — вся европейская часть России, как для точки отеля). Раздел «Чем заняться»
   * показывает здесь округ отеля: объект почти всегда рядом с ним. Это вид карты, а не данные: точкой он не становится.
   */
  emptyView?: { center: MapPoint; zoom: number };
}

/**
 * Карта выбора точки отеля в админке — та же основа, что у карты на главной
 * (components/map/yandexLeaflet.ts): тайлы Яндекса, кнопки масштаба, логотип, метка отеля.
 * Нажатие на карту ставит метку в это место. Без мыши: карта — одна остановка Tab, стрелки
 * двигают её, «+» и «−» меняют масштаб, а точку ставит кнопка «в центр карты» рядом; центр
 * отмечен крестиком. Только клиент — подключается через next/dynamic без SSR.
 */
export default function LocationPickerMap({ apiKey, point, interactive, markerLabel, ariaLabel, onPick, onReady, emptyView }: LocationPickerMapProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const markerRef = useRef<L.Marker | null>(null);
  // Последние колбэки и точка — без пересоздания карты при каждом рендере формы
  const latest = useRef({ onPick, onReady, point, interactive, emptyView });
  useEffect(() => {
    latest.current = { onPick, onReady, point, interactive, emptyView };
  });

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const start = latest.current.point;
    const fallback = latest.current.emptyView ?? NO_POINT_VIEW;
    const map = createYandexMap(container, {
      apiKey,
      center: start ?? fallback.center,
      zoom: start ? PICK_ZOOM : fallback.zoom,
    });
    mapRef.current = map;
    map.on("click", (event: L.LeafletMouseEvent) => {
      // Вне режима изменения клик ничего не меняет
      if (!latest.current.interactive) return;
      latest.current.onPick({ lat: round(event.latlng.lat), lng: round(event.latlng.lng) });
    });
    const stopWatching = watchMapSize(map, container);
    latest.current.onReady({
      center: () => {
        const center = map.getCenter();
        return { lat: round(center.lat), lng: round(center.lng) };
      },
      show: (target) => map.setView([target.lat, target.lng], Math.max(map.getZoom(), PICK_ZOOM)),
    });
    return () => {
      stopWatching();
      map.remove();
      mapRef.current = null;
      markerRef.current = null;
    };
  }, [apiKey]);

  // Метка — на выбранной точке
  const lat = point?.lat;
  const lng = point?.lng;
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    markerRef.current?.remove();
    markerRef.current = lat !== undefined && lng !== undefined ? hotelMarker({ lat, lng }, markerLabel).addTo(map) : null;
  }, [lat, lng, markerLabel]);

  return (
    <>
      <div
        ref={containerRef}
        role="region"
        aria-label={ariaLabel}
        /* leaflet.css подключается вне слоёв и перебивает утилиты Tailwind — им нужен «!» */
        className="@container absolute inset-0 rounded-[inherit] bg-transparent! [font-family:inherit]! focus-visible:outline-2 focus-visible:-outline-offset-4! focus-visible:outline-accent"
      />
      {/* Крестик в центре карты — куда встанет точка по кнопке «в центр карты» */}
      {interactive && (
      <span aria-hidden className="pointer-events-none absolute left-1/2 top-1/2 z-[400] h-6 w-6 -translate-x-1/2 -translate-y-1/2">
        <span className="absolute left-1/2 top-0 h-full w-px -translate-x-1/2 bg-foreground/60" />
        <span className="absolute top-1/2 left-0 h-px w-full -translate-y-1/2 bg-foreground/60" />
      </span>
      )}
    </>
  );
}
