"use client";

import L from "leaflet";
import { useEffect, useRef } from "react";
import { createYandexMap, hotelMarker, type MapPoint } from "@/components/map/yandexLeaflet";

export interface LeisureMapPlace {
  id: string;
  title: string;
  coordinates: MapPoint;
}

export interface LeisureLeafletMapProps {
  apiKey: string;
  /** Места текущего фильтра, у которых есть координаты */
  places: LeisureMapPlace[];
  /** Точка отеля из контактов; null — метки отеля нет */
  hotelPoint: MapPoint | null;
  hotelLabel: string;
  selectedId: string | null;
  ariaLabel: string;
  /** viaKeyboard: выбор сделан с клавиатуры — фокус перейдёт на плашку */
  onSelect: (id: string | null, viaKeyboard: boolean) => void;
  onStatus: (status: "ready" | "failed") => void;
  /**
   * page — карта в странице (на сенсорном экране страницу прокручивает один палец, карту двигают двумя);
   * dialog — карта на весь экран; preview — компактное превью без управления: ни жестов, ни кнопок, ни фокуса на метках
   */
  mode?: "page" | "dialog" | "preview";
}

/** Масштаб одиночной точки и верхний предел подгонки границ: одно место не должно прилипать к тайлам */
const SINGLE_ZOOM = 15;
const FIT_MAX_ZOOM = 16;
const FIT_PADDING: L.PointExpression = [56, 56];
const PIN_BASE =
  "flex h-9 w-9 items-center justify-center rounded-full border-[3px] border-background shadow-lg transition-transform duration-150";

/** Метка места: круглая точка акцентного цвета; выбранная — тёмная и крупнее. Метка отеля — другая (подпись на тёмной плашке) */
function pinElement(selected: boolean): HTMLElement {
  const root = document.createElement("div");
  root.setAttribute("aria-hidden", "true");
  root.className = `${PIN_BASE} ${selected ? "scale-125 bg-foreground" : "bg-accent"}`;
  const dot = document.createElement("span");
  dot.className = "h-2.5 w-2.5 rounded-full bg-background";
  root.append(dot);
  return root;
}

function pinIcon(selected: boolean): L.DivIcon {
  return L.divIcon({
    html: pinElement(selected),
    className:
      "rounded-full focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent",
    iconSize: [36, 36],
    iconAnchor: [18, 18],
  });
}

function fitTo(map: L.Map, points: MapPoint[]) {
  if (points.length === 0) return;
  if (points.length === 1) {
    map.setView([points[0].lat, points[0].lng], SINGLE_ZOOM, { animate: false });
    return;
  }
  map.fitBounds(L.latLngBounds(points.map((p) => [p.lat, p.lng] as L.LatLngTuple)), { padding: FIT_PADDING, maxZoom: FIT_MAX_ZOOM, animate: false });
}

/**
 * Карта «Чем заняться» на Leaflet с тайлами Яндекса (общая основа — components/map/yandexLeaflet.ts, изоляция
 * слоёв сохранена). Только клиент: подключается динамическим импортом. Маркеры мест кликабельны и доступны с
 * клавиатуры (Tab, Enter, Пробел), метка отеля — нет и выглядит иначе. Состав маркеров следует за фильтром без
 * пересоздания карты; границы подгоняются под места фильтра и точку отеля, как только у контейнера появился
 * размер (карта может создаваться в ещё скрытом контейнере). Плашку выбранного места рисует родитель.
 */
export default function LeisureLeafletMap({ apiKey, places, hotelPoint, hotelLabel, selectedId, ariaLabel, onSelect, onStatus, mode = "page" }: LeisureLeafletMapProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const layerRef = useRef<L.LayerGroup | null>(null);
  const markersRef = useRef(new Map<string, L.Marker>());
  const sizedRef = useRef(false);
  const callbacks = useRef({ onSelect, onStatus });
  const placesRef = useRef(places);
  const hotelRef = useRef(hotelPoint);
  // Свежие значения для обработчиков карты, живущих дольше одного рендера; эффект стоит первым
  useEffect(() => {
    callbacks.current = { onSelect, onStatus };
    placesRef.current = places;
    hotelRef.current = hotelPoint;
  });

  const hotelLat = hotelPoint?.lat;
  const hotelLng = hotelPoint?.lng;

  // Карта: создаётся один раз на ключ и точку отеля
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const first = hotelRef.current ?? placesRef.current[0]?.coordinates;
    if (!first) return;
    sizedRef.current = false;
    const markers = markersRef.current;
    let map: L.Map;
    try {
      map = createYandexMap(container, {
        apiKey,
        center: first,
        zoom: 13,
        // Общее правило недоступности тайлов (lib/mapTileStatus.ts): ни один тайл не пришёл — один раз сообщаем «сбой»
        onTileStatus: (status) => {
          if (status === "unavailable") callbacks.current.onStatus("failed");
        },
        pageScroll: mode === "page",
      });
    } catch {
      callbacks.current.onStatus("failed");
      return;
    }
    if (mode === "preview") {
      map.dragging.disable();
      map.touchZoom.disable();
      map.doubleClickZoom.disable();
      map.boxZoom.disable();
      map.keyboard.disable();
      map.scrollWheelZoom.disable();
    }
    mapRef.current = map;
    const layer = L.layerGroup().addTo(map);
    layerRef.current = layer;
    if (hotelRef.current) hotelMarker(hotelRef.current, hotelLabel).addTo(map);
    map.on("click", () => callbacks.current.onSelect(null, false));
    callbacks.current.onStatus("ready");

    const allPoints = () => [...placesRef.current.map((p) => p.coordinates), ...(hotelRef.current ? [hotelRef.current] : [])];
    const observer = new ResizeObserver(() => {
      // Скрытый контейнер (второй экран мобильной карты) имеет размер 0×0: пересчёт на нём сдвинул бы центр карты,
      // а при возврате размер совпадает с прежним и пересчёт не нужен
      if (container.clientWidth === 0 || container.clientHeight === 0) return;
      map.invalidateSize();
      if (!sizedRef.current) {
        sizedRef.current = true;
        fitTo(map, allPoints());
      }
    });
    observer.observe(container);

    return () => {
      observer.disconnect();
      markers.clear();
      layerRef.current = null;
      mapRef.current = null;
      map.remove();
    };
  }, [apiKey, hotelLat, hotelLng, hotelLabel, mode]);

  // Маркеры: следуют за составом мест фильтра
  useEffect(() => {
    const map = mapRef.current;
    const layer = layerRef.current;
    if (!map || !layer) return;
    layer.clearLayers();
    markersRef.current.clear();
    for (const place of places) {
      const marker = L.marker([place.coordinates.lat, place.coordinates.lng], {
        icon: pinIcon(false),
        title: place.title,
        keyboard: mode !== "preview",
        interactive: mode !== "preview",
        riseOnHover: mode !== "preview",
      });
      marker.on("click", (event: L.LeafletMouseEvent) => {
        const original = event.originalEvent as Event | undefined;
        callbacks.current.onSelect(place.id, original instanceof KeyboardEvent);
      });
      marker.addTo(layer);
      const element = marker.getElement();
      if (element) {
        // Enter выбирает место на нажатии (preventDefault на keydown отменяет keypress — Leaflet не сработает вторым
        // разом); Пробел — на отпускании: кнопка плашки, получив фокус, иначе «нажалась» бы тем же Пробелом
        const select = (event: KeyboardEvent) => marker.fire("click", { originalEvent: event });
        element.addEventListener("keydown", (event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            select(event);
          } else if (event.key === " ") {
            event.preventDefault();
          }
        });
        element.addEventListener("keyup", (event) => {
          if (event.key === " ") select(event);
        });
      }
      markersRef.current.set(place.id, marker);
    }
    // Новый состав — новые границы (если контейнер уже имеет размер; иначе подгонит наблюдатель)
    if (sizedRef.current) {
      fitTo(map, [...places.map((p) => p.coordinates), ...(hotelRef.current ? [hotelRef.current] : [])]);
    }
  }, [places, apiKey, hotelLat, hotelLng, hotelLabel, mode]);

  // Выбранное место подсвечивается: меняется значок только у прежнего и нового выбранного. Внешний элемент
  // значка Leaflet переиспользует, поэтому фокус, подпись и обработчик клавиши остаются на месте
  useEffect(() => {
    const markers = markersRef.current;
    markers.forEach((marker, id) => {
      const wanted = id === selectedId;
      if (marker.options.zIndexOffset === (wanted ? 1000 : 0)) return;
      marker.setZIndexOffset(wanted ? 1000 : 0);
      marker.setIcon(pinIcon(wanted));
    });
  }, [selectedId, places, apiKey, hotelLat, hotelLng, hotelLabel]);

  return (
    <div
      ref={containerRef}
      role="region"
      aria-label={ariaLabel}
      /* leaflet.css подключается вне слоёв и перебивает утилиты Tailwind по тем же свойствам, поэтому «!» */
      className="@container absolute inset-0 rounded-[inherit] bg-transparent! [font-family:inherit]! focus-visible:outline-2 focus-visible:-outline-offset-4! focus-visible:outline-accent"
    />
  );
}
