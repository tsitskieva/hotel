"use client";

import L from "leaflet";
import { useEffect, useRef, type MutableRefObject, type RefObject } from "react";
import { createYandexMap, type MapPoint } from "@/components/map/yandexLeaflet";
import { spreadMarkers, viewDiffers, type SpreadHotel } from "@/lib/leisureMapSpread";

export interface LeisureMapPlace {
  id: string;
  title: string;
  coordinates: MapPoint;
}

/** Управление камерой снаружи (кнопка «Вернуть общий вид», возврат фокуса после закрытия плашки) */
export interface LeisureMapController {
  /** Вернуть обзор: отель и все места карты */
  showAll: () => void;
  /** Вернуть фокус на маркер места (после снятия выбора крестиком плашки) */
  focusPlace: (id: string) => void;
  /** Фокус на саму карту (кнопка «Вернуть общий вид» исчезает после нажатия — фокусу нужно куда-то перейти) */
  focusMap: () => void;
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
  /** Заполняется управлением камерой; родитель рисует кнопку обзора сам */
  controllerRef?: MutableRefObject<LeisureMapController | null>;
  /**
   * Вид карты отличается от общего обзора (true) или совпал с ним (false). Допуск и гистерезис — lib/leisureMapSpread.ts. Небольшое
   * автоматическое смещение ради видимости выбранной метки отличием не считается
   */
  onViewChange?: (differs: boolean) => void;
  /** Плашка выбранного места поверх карты: выбранный маркер не должен оказаться под ней */
  plateRef?: RefObject<HTMLElement | null>;
}

/** Масштаб одиночной точки и верхний предел подгонки границ: одно место не должно прилипать к тайлам */
const SINGLE_ZOOM = 15;
const FIT_MAX_ZOOM = 16;
/** Шаг масштаба обзора: целый шаг оставлял вокруг точек до половины кадра пустого места */
const FIT_ZOOM_SNAP = 0.25;
/**
 * Поля обзора: сверху — кнопка «Вернуть общий вид» и метка, справа — кнопки масштаба, снизу — логотип и атрибуция Яндекса.
 * В превью управления нет, поля минимальные (оно всего 176 px высотой)
 */
const FIT_PADDING: Record<"interactive" | "preview", { topLeft: L.PointTuple; bottomRight: L.PointTuple }> = {
  interactive: { topLeft: [40, 64], bottomRight: [64, 64] },
  preview: { topLeft: [20, 20], bottomRight: [20, 20] },
};
/** Радиус метки и зазор до края: ближе к краю выбранный маркер сдвигается */
const EDGE_MARGIN = 28;
const CONTROLS_INSET = 56;
const BOTTOM_BAND = 64;

const PIN_BASE = "flex h-9 w-9 items-center justify-center rounded-full border-[3px] border-background shadow-md transition-transform duration-150";
/** Коричневый из палитры сайта: тёмный тон текста, подмешанный к акценту */
const PIN_IDLE = "bg-[color-mix(in_oklab,var(--foreground)_72%,var(--accent))]";
const PIN_SELECTED = "scale-[1.3] bg-accent shadow-lg ring-4 ring-accent/35";

/** Метка места: круглая; выбранная — терракотовая, крупнее, с кольцом (не только цвет). Метка отеля — домик и подпись */
function pinElement(selected: boolean): HTMLElement {
  const root = document.createElement("div");
  root.setAttribute("aria-hidden", "true");
  root.className = `${PIN_BASE} ${selected ? PIN_SELECTED : PIN_IDLE}`;
  const dot = document.createElement("span");
  dot.className = selected ? "h-3 w-3 rounded-full bg-background" : "h-2.5 w-2.5 rounded-full bg-background";
  root.append(dot);
  return root;
}

function pinIcon(selected: boolean): L.DivIcon {
  return L.divIcon({
    html: pinElement(selected),
    className: "rounded-full focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-accent",
    iconSize: [36, 36],
    iconAnchor: [18, 18],
  });
}

const SVG_NS = "http://www.w3.org/2000/svg";

/** Домик той же семьи, что значки сайта (сетка 24, линия 1.5, скруглённые концы): в наборе иконок сайта домика нет */
function houseGlyph(): SVGElement {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "1.75");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("class", "h-6 w-6");
  const path = document.createElementNS(SVG_NS, "path");
  path.setAttribute("d", "M4 11.2 12 4.5l8 6.7V19a1 1 0 0 1-1 1h-4.5v-5.5h-5V20H5a1 1 0 0 1-1-1v-7.8Z");
  svg.append(path);
  return svg;
}

/** Метка отеля: белый домик на терракотовой подложке со светлой обводкой, чуть крупнее меток мест, и постоянная подпись под ней */
function hotelElement(label: string): HTMLElement {
  const root = document.createElement("div");
  root.setAttribute("aria-hidden", "true");
  root.className = "pointer-events-none absolute left-0 top-0 -translate-x-1/2 -translate-y-1/2";
  const badge = document.createElement("span");
  badge.className = "flex h-11 w-11 items-center justify-center rounded-full border-[3px] border-background bg-accent text-white shadow-lg";
  badge.append(houseGlyph());
  const pill = document.createElement("span");
  pill.className =
    "absolute left-1/2 top-full mt-1 max-w-56 -translate-x-1/2 truncate whitespace-nowrap rounded-full border border-foreground/10 bg-card px-2.5 py-1 text-xs font-semibold text-foreground shadow-md";
  pill.textContent = label;
  root.append(badge, pill);
  return root;
}

/** Метка отеля на точке. Не интерактивна: карта под ней двигается как обычно. Над местами, но под выбранным местом */
function leisureHotelMarker(point: MapPoint, label: string): L.Marker {
  return L.marker([point.lat, point.lng], {
    icon: L.divIcon({ html: hotelElement(label), className: "", iconSize: [0, 0], iconAnchor: [0, 0] }),
    interactive: false,
    keyboard: false,
    zIndexOffset: 500,
  });
}

const SELECTED_Z = 1000;
/** Значок отеля — 44 px; подпись под ним отстоит на 4 px (hotelElement) */
const HOTEL_RADIUS = 22;
/** Радиус метки места: от поля обзора отнимается при расчёте области отвода */
const PIN_EDGE = 22;
const HOTEL_LABEL_GAP = 4;
const HOTEL_LABEL_FALLBACK = { width: 112, height: 24 };

/** Точки обзора: отель и все места */
function overviewPoints(places: LeisureMapPlace[], hotel: MapPoint | null): MapPoint[] {
  return [...places.map((place) => place.coordinates), ...(hotel ? [hotel] : [])];
}

function fitTo(map: L.Map, points: MapPoint[], mode: "interactive" | "preview") {
  if (points.length === 0) return;
  if (points.length === 1) {
    map.setView([points[0].lat, points[0].lng], SINGLE_ZOOM, { animate: false });
    return;
  }
  const padding = FIT_PADDING[mode];
  map.fitBounds(L.latLngBounds(points.map((p) => [p.lat, p.lng] as L.LatLngTuple)), {
    paddingTopLeft: padding.topLeft,
    paddingBottomRight: padding.bottomRight,
    maxZoom: FIT_MAX_ZOOM,
    animate: false,
  });
}

/**
 * Карта «Чем заняться» на Leaflet с тайлами Яндекса (общая основа — components/map/yandexLeaflet.ts, изоляция
 * слоёв сохранена). Только клиент: подключается динамическим импортом. Маркеры мест кликабельны и доступны с
 * клавиатуры (Tab, Enter, Пробел), метка отеля — нет и выглядит иначе. Плашку выбранного места рисует родитель.
 *
 * Камера. Обзор (отель и все места с умеренными полями) ставится при первой загрузке, при РЕАЛЬНОМ изменении состава мест
 * (смена фильтра) и по явной просьбе (`controllerRef.showAll`); при изменении ширины контейнера — только пока пользователь карту
 * не трогал. Выбор места, снятие выбора, перерисовка родителя, фото и подробности вид не меняют: состав мест сравнивается по
 * содержимому (подпись состава), а не по ссылке на массив — именно новая ссылка при каждой перерисовке прежде заново
 * подгоняла границы и сбрасывала масштаб после клика. Выбранный маркер, оказавшийся под плашкой или у края, сдвигается ровно настолько,
 * чтобы стать видимым; масштаб при этом не меняется.
 */
export default function LeisureLeafletMap({
  apiKey,
  places,
  hotelPoint,
  hotelLabel,
  selectedId,
  ariaLabel,
  onSelect,
  onStatus,
  mode = "page",
  controllerRef,
  plateRef,
  onViewChange,
}: LeisureLeafletMapProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const layerRef = useRef<L.LayerGroup | null>(null);
  /** Тонкие линии от отведённых меток к настоящим местам */
  const linesRef = useRef<L.LayerGroup | null>(null);
  const hotelMarkerRef = useRef<L.Marker | null>(null);
  const markersRef = useRef(new Map<string, L.Marker>());
  const sizedRef = useRef(false);
  /** Вид отличается от общего обзора (то же значение у кнопки «Вернуть общий вид»); пока отличается, ширина контейнера обзор не пересчитывает */
  const divergedRef = useRef(false);
  /** Вид общего обзора, с которым сравнивается текущий; null — обзор ещё не поставлен или ставится прямо сейчас */
  const referenceRef = useRef<{ center: L.LatLng; zoom: number } | null>(null);
  /** Изменение вида кодом (обзор, сдвиг): не считается действием пользователя */
  const programmaticRef = useRef(0);
  const fittedSignatureRef = useRef<string | null>(null);
  const previousSelectedRef = useRef<string | null>(null);
  const callbacks = useRef({ onSelect, onStatus, onViewChange });
  const placesRef = useRef(places);
  const hotelRef = useRef(hotelPoint);
  const selectedRef = useRef(selectedId);
  const plateElementRef = useRef(plateRef);
  const placesSignatureRef = useRef("");
  const fitMode = mode === "preview" ? "preview" : "interactive";
  /** Состав мест по содержимому: ссылка на массив у родителя новая при каждой перерисовке */
  const signature = places.map((place) => `${place.id}|${place.title}|${place.coordinates.lat},${place.coordinates.lng}`).join(";");
  // Свежие значения для обработчиков карты, живущих дольше одного рендера; эффект стоит первым
  useEffect(() => {
    callbacks.current = { onSelect, onStatus, onViewChange };
    placesRef.current = places;
    hotelRef.current = hotelPoint;
    selectedRef.current = selectedId;
    plateElementRef.current = plateRef;
    placesSignatureRef.current = signature;
  });

  const hotelLat = hotelPoint?.lat;
  const hotelLng = hotelPoint?.lng;
  const hasAnyPoint = hotelPoint !== null || places.length > 0;

  /** Изменение вида кодом: события карты в это время не считаются действием пользователя */
  function programmatic(action: (map: L.Map) => void) {
    const map = mapRef.current;
    if (!map) return;
    programmaticRef.current += 1;
    try {
      action(map);
    } finally {
      programmaticRef.current -= 1;
    }
  }

  /** Размер подписи отеля в пикселях экрана — по настоящему элементу (текст подписи зависит от отеля) */
  function hotelFootprint(): SpreadHotel | null {
    const hotel = hotelRef.current;
    const map = mapRef.current;
    if (!hotel || !map) return null;
    const pill = hotelMarkerRef.current?.getElement()?.firstElementChild?.lastElementChild as HTMLElement | null | undefined;
    const width = pill?.offsetWidth || HOTEL_LABEL_FALLBACK.width;
    const height = pill?.offsetHeight || HOTEL_LABEL_FALLBACK.height;
    const top = HOTEL_RADIUS + HOTEL_LABEL_GAP;
    return {
      center: map.project([hotel.lat, hotel.lng], map.getZoom()),
      radius: HOTEL_RADIUS,
      label: { halfWidth: width / 2, top, bottom: top + height },
    };
  }

  /**
   * Развести перекрывающиеся метки при текущем масштабе: перекрывшая домик, подпись или другую метку отводится в свободную сторону,
   * линия показывает настоящее место; при приближении метка возвращается сама. Зависит только от масштаба и состава (не от выбора
   * и не от сдвига), поэтому вызывается при смене состава, масштаба и метки отеля — и больше нигде.
   */
  function applySpread() {
    const map = mapRef.current;
    const lines = linesRef.current;
    if (!map || !lines) return;
    const zoom = map.getZoom();
    const project = (point: MapPoint) => map.project([point.lat, point.lng], zoom);
    const items = placesRef.current.map((place) => ({ id: place.id, p: project(place.coordinates) }));
    const hotelPx = hotelRef.current ? [project(hotelRef.current)] : [];
    const points = [...items.map((item) => item.p), ...hotelPx];
    // Область отвода: границы всех точек с полями обзора (минус радиус метки) — отведённая метка остаётся в кадре обзора
    const pad = FIT_PADDING[fitMode];
    const area = {
      minX: Math.min(...points.map((p) => p.x)) - Math.max(pad.topLeft[0] - PIN_EDGE, 0),
      minY: Math.min(...points.map((p) => p.y)) - Math.max(pad.topLeft[1] - PIN_EDGE, 0),
      maxX: Math.max(...points.map((p) => p.x)) + Math.max(pad.bottomRight[0] - PIN_EDGE, 0),
      maxY: Math.max(...points.map((p) => p.y)) + Math.max(pad.bottomRight[1] - PIN_EDGE, 0),
    };
    const offsets = spreadMarkers(items, hotelFootprint(), points.length > 0 ? area : undefined);
    lines.clearLayers();
    for (const place of placesRef.current) {
      const marker = markersRef.current.get(place.id);
      if (!marker) continue;
      const truth = L.latLng(place.coordinates.lat, place.coordinates.lng);
      const offset = offsets.get(place.id);
      if (!offset) {
        if (!marker.getLatLng().equals(truth, 0)) marker.setLatLng(truth);
        continue;
      }
      const moved = map.unproject(project(place.coordinates).add([offset.x, offset.y]), zoom);
      marker.setLatLng(moved);
      // Линия и точка на настоящем месте: метка отведена, но место читается
      L.polyline([truth, moved], { interactive: false, weight: 1.5, dashArray: "3 2", className: "stroke-foreground/55" }).addTo(lines);
      L.circleMarker(truth, { interactive: false, radius: 3, weight: 0, fillOpacity: 1, className: "fill-foreground/70" }).addTo(lines);
    }
  }

  /** Общий обзор: отель и все места; затем он становится «видом для сравнения» кнопки «Вернуть общий вид» */
  function overviewView(map: L.Map) {
    referenceRef.current = null;
    fitTo(map, overviewPoints(placesRef.current, hotelRef.current), fitMode);
    applySpread();
    referenceRef.current = { center: map.getCenter(), zoom: map.getZoom() };
    divergedRef.current = false;
    callbacks.current.onViewChange?.(false);
  }

  /** Сверить текущий вид с обзором. Во время изменений кодом (обзор, сдвиг ради видимости метки) — пропуск */
  function evaluateView() {
    const map = mapRef.current;
    const reference = referenceRef.current;
    if (!map || !reference || programmaticRef.current > 0) return;
    const size = map.getSize();
    if (size.x === 0 || size.y === 0) return;
    const offset = map.latLngToContainerPoint(reference.center).distanceTo(size.divideBy(2));
    const next = viewDiffers(map.getZoom() - reference.zoom, offset, divergedRef.current);
    if (next === divergedRef.current) return;
    divergedRef.current = next;
    callbacks.current.onViewChange?.(next);
  }

  // Карта: создаётся один раз на ключ, режим и наличие точек
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const first = hotelRef.current ?? placesRef.current[0]?.coordinates;
    if (!first) return;
    sizedRef.current = false;
    divergedRef.current = false;
    referenceRef.current = null;
    callbacks.current.onViewChange?.(false);
    fittedSignatureRef.current = null;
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
    // Дробный шаг масштаба нужен только подгонке обзора; ручные «+» и «−» по-прежнему шагают на целую единицу
    map.options.zoomSnap = FIT_ZOOM_SNAP;
    map.options.zoomDelta = 1;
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
    linesRef.current = L.layerGroup().addTo(map);
    map.on("click", () => callbacks.current.onSelect(null, false));
    map.on("zoomend", applySpread);
    map.on("moveend zoomend", evaluateView);
    callbacks.current.onStatus("ready");

    const observer = new ResizeObserver(() => {
      // Скрытый контейнер (второй экран мобильной карты) имеет размер 0×0: пересчёт на нём сдвинул бы центр карты,
      // а при возврате размер совпадает с прежним и пересчёт не нужен
      if (container.clientWidth === 0 || container.clientHeight === 0) return;
      programmaticRef.current += 1;
      try {
        map.invalidateSize();
        // Первый размер — первый обзор; позже обзор пересчитывается, только пока вид совпадает с ним
        if (!sizedRef.current || !divergedRef.current) {
          sizedRef.current = true;
          fittedSignatureRef.current = placesSignatureRef.current;
          overviewView(map);
        }
      } finally {
        programmaticRef.current -= 1;
      }
      evaluateView();
    });
    observer.observe(container);

    if (controllerRef) {
      controllerRef.current = {
        showAll: () => programmatic(overviewView),
        focusPlace: (id) => markers.get(id)?.getElement()?.focus({ preventScroll: true }),
        focusMap: () => container.focus({ preventScroll: true }),
      };
    }

    return () => {
      observer.disconnect();
      if (controllerRef) controllerRef.current = null;
      markers.clear();
      layerRef.current = null;
      linesRef.current = null;
      hotelMarkerRef.current = null;
      referenceRef.current = null;
      mapRef.current = null;
      map.remove();
    };
    // programmatic и fitMode — функции/значения этого рендера без собственного состояния; карта пересоздаётся только по ключу и режиму
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [apiKey, mode, hasAnyPoint]);

  // Метка отеля: своя, не общая с остальными картами сайта; меняется только вместе с точкой или названием
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !hotelRef.current) return;
    const marker = leisureHotelMarker(hotelRef.current, hotelLabel).addTo(map);
    hotelMarkerRef.current = marker;
    applySpread();
    return () => {
      marker.remove();
      if (hotelMarkerRef.current === marker) hotelMarkerRef.current = null;
    };
    // applySpread — функция этого рендера, читает только refs
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [apiKey, mode, hasAnyPoint, hotelLat, hotelLng, hotelLabel]);

  // Маркеры: следуют за составом мест фильтра; пересоздаются только при реальном изменении состава
  useEffect(() => {
    const map = mapRef.current;
    const layer = layerRef.current;
    if (!map || !layer) return;
    layer.clearLayers();
    markersRef.current.clear();
    for (const place of placesRef.current) {
      const wanted = place.id === selectedRef.current;
      const marker = L.marker([place.coordinates.lat, place.coordinates.lng], {
        icon: pinIcon(wanted),
        title: place.title,
        keyboard: mode !== "preview",
        interactive: mode !== "preview",
        riseOnHover: mode !== "preview",
        zIndexOffset: wanted ? SELECTED_Z : 0,
      });
      marker.on("click", (event: L.LeafletMouseEvent) => {
        const original = event.originalEvent as Event | undefined;
        callbacks.current.onSelect(place.id, original instanceof KeyboardEvent);
      });
      marker.addTo(layer);
      const element = marker.getElement();
      if (element) {
        element.setAttribute("aria-pressed", String(wanted));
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
    applySpread();
    // Новый состав — новый обзор (если контейнер уже имеет размер; иначе подгонит наблюдатель). Тот же состав — вид не трогаем
    if (sizedRef.current && fittedSignatureRef.current !== signature) {
      fittedSignatureRef.current = signature;
      programmatic(overviewView);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signature, apiKey, mode, hasAnyPoint]);

  // Выбранное место: меняется значок только у прежнего и нового выбранного. Внешний элемент значка Leaflet переиспользует,
  // поэтому фокус, подпись и обработчик клавиши остаются на месте. Выбранный маркер поверх соседей и метки отеля
  useEffect(() => {
    const map = mapRef.current;
    markersRef.current.forEach((marker, id) => {
      const wanted = id === selectedId;
      if (marker.options.zIndexOffset === (wanted ? SELECTED_Z : 0) && marker.getElement()?.getAttribute("aria-pressed") === String(wanted)) return;
      marker.setZIndexOffset(wanted ? SELECTED_Z : 0);
      marker.setIcon(pinIcon(wanted));
      marker.getElement()?.setAttribute("aria-pressed", String(wanted));
    });

    // Выбор нового места: показать маркер, если он под плашкой или у края. Только сдвиг, масштаб не меняется
    const changed = previousSelectedRef.current !== selectedId;
    previousSelectedRef.current = selectedId;
    const marker = selectedId ? markersRef.current.get(selectedId) : undefined;
    if (!changed || !map || !marker || mode === "preview") return;
    const size = map.getSize();
    if (size.x === 0 || size.y === 0) return;
    const point = map.latLngToContainerPoint(marker.getLatLng());
    let top = CONTROLS_INSET;
    let bottom = size.y - BOTTOM_BAND;
    const left = EDGE_MARGIN;
    const right = size.x - CONTROLS_INSET;
    const plate = plateElementRef.current?.current;
    const container = containerRef.current;
    if (plate && container) {
      const plateBox = plate.getBoundingClientRect();
      const box = container.getBoundingClientRect();
      const plateTop = plateBox.top - box.top;
      const overlapsX = point.x >= plateBox.left - box.left - EDGE_MARGIN && point.x <= plateBox.right - box.left + EDGE_MARGIN;
      if (overlapsX) bottom = Math.min(bottom, plateTop - EDGE_MARGIN);
    }
    if (bottom < top) return;
    top = Math.min(top, bottom);
    const dx = point.x < left ? left - point.x : point.x > right ? right - point.x : 0;
    const dy = point.y < top ? top - point.y : point.y > bottom ? bottom - point.y : 0;
    if (dx === 0 && dy === 0) return;
    // Такой сдвиг — не действие пользователя: если вид совпадал с обзором, он остаётся «обзором» (кнопка не появляется)
    const atOverview = !divergedRef.current;
    programmaticRef.current += 1;
    map.once("moveend", () => {
      programmaticRef.current = Math.max(0, programmaticRef.current - 1);
      if (atOverview && mapRef.current === map) referenceRef.current = { center: map.getCenter(), zoom: map.getZoom() };
      evaluateView();
    });
    map.panBy([-dx, -dy], { animate: !window.matchMedia("(prefers-reduced-motion: reduce)").matches, duration: 0.25 });
  }, [selectedId, signature, apiKey, mode, hasAnyPoint]);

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
