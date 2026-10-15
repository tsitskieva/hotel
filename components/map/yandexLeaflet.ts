import L from "leaflet";
import "leaflet/dist/leaflet.css";

/**
 * Общая основа карт сайта на Leaflet с тайлами Яндекса: карта блока «Расположение» на главной
 * (components/landing/LocationLeafletMap.tsx) и выбор точки отеля в админке
 * (components/admin/contacts/LocationPickerMap.tsx). Тайлы, логотип и атрибуция по условиям
 * API Тайлов, кнопки масштаба и метка отеля — одни на обе карты. Только клиент: Leaflet обращается
 * к window при импорте, модули с ним подключаются через next/dynamic без SSR.
 */

/**
 * Документированный запрос API Тайлов Яндекса. projection=web_mercator — та же сферическая
 * проекция, что у Leaflet по умолчанию: с проекцией по умолчанию (эллиптической) тайлы легли бы
 * со сдвигом по широте и метка ушла бы с дома. scale=2 — чёткие тайлы на плотных экранах.
 */
function tileUrl(apiKey: string, scale: number): string {
  return (
    `https://tiles.api-maps.yandex.ru/v1/tiles/?apikey=${encodeURIComponent(apiKey)}` +
    `&lang=ru_RU&x={x}&y={y}&z={z}&l=map&scale=${scale}&projection=web_mercator`
  );
}
/** Тайлы есть для z 0–20 */
export const MAX_ZOOM = 20;
/** Условия API Тайлов: логотип Яндекса в углу карты, ссылкой на главную Яндекс Карт */
const YANDEX_MAPS_URL = "https://yandex.ru/maps";
const YANDEX_TERMS_URL = "https://yandex.ru/legal/maps_termsofuse/";

export interface MapPoint {
  lat: number;
  lng: number;
}

/** Метка отеля: подпись и точка, нижний центр точки — ровно на координатах */
function markerElement(label: string): HTMLElement {
  const root = document.createElement("div");
  root.setAttribute("aria-hidden", "true");
  root.className =
    "pointer-events-none absolute left-0 top-0 flex -translate-x-1/2 -translate-y-full flex-col items-center";
  const pill = document.createElement("span");
  pill.className =
    "whitespace-nowrap rounded-full bg-foreground px-3 py-1.5 text-xs font-semibold tracking-wide text-background shadow-lg";
  pill.textContent = label;
  const stem = document.createElement("span");
  stem.className = "h-2.5 w-0.5 bg-foreground";
  // Отрицательный нижний отступ — половина точки: низ метки приходится на центр точки
  const dot = document.createElement("span");
  dot.className = "-mb-[7px] h-3.5 w-3.5 rounded-full border-[3px] border-background bg-accent shadow";
  root.append(pill, stem, dot);
  return root;
}

/** Метка отеля на точке; не интерактивна — карта под ней двигается как обычно */
export function hotelMarker(point: MapPoint, label: string): L.Marker {
  return L.marker([point.lat, point.lng], {
    icon: L.divIcon({ html: markerElement(label), className: "", iconSize: [0, 0], iconAnchor: [0, 0] }),
    interactive: false,
    keyboard: false,
  });
}

const YandexLogo = L.Control.extend({
  onAdd() {
    const link = L.DomUtil.create("a", "block m-0!") as HTMLAnchorElement;
    link.href = YANDEX_MAPS_URL;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.setAttribute("aria-label", "Яндекс Карты (откроется в новой вкладке)");
    // Официальный логотип из документации API Тайлов; отступы уже заложены в сам файл
    const img = L.DomUtil.create("img", "block", link) as HTMLImageElement;
    img.src = "/images/yandex-logo-ru.svg";
    img.alt = "";
    img.width = 88;
    img.height = 48;
    L.DomEvent.disableClickPropagation(link);
    return link;
  },
});

/**
 * Карта с тайлами Яндекса, кнопками масштаба, логотипом и атрибуцией. Колесо мыши над картой
 * прокручивает страницу; масштаб — кнопками, щипком и с клавиатуры.
 */
export function createYandexMap(container: HTMLElement, { apiKey, center, zoom }: { apiKey: string; center: MapPoint; zoom: number }): L.Map {
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  // Панели, popup и кнопки Leaflet несут z-index 400–1000 из leaflet.css. Пока у контейнера нет своего
  // stacking context, они сравниваются со слоями страницы напрямую и при прокрутке рисуются поверх
  // шапки (sticky z-50) и её меню. isolation запирает все слои карты внутри контейнера: карта целиком
  // становится слоем auto — ниже шапки и лайтбокса, popup и кнопки внутри неё работают как раньше.
  // Не overflow и не z-index шапки: первый обрезал бы popup у края, второй пришлось бы наращивать.
  container.style.isolation = "isolate";

  const map = L.map(container, {
    center: [center.lat, center.lng],
    zoom,
    maxZoom: MAX_ZOOM,
    // Колесо над картой прокручивает страницу; масштаб — кнопками, щипком и с клавиатуры
    scrollWheelZoom: false,
    zoomControl: false,
    attributionControl: false,
    zoomAnimation: !reducedMotion,
    fadeAnimation: !reducedMotion,
    markerZoomAnimation: !reducedMotion,
  });

  L.tileLayer(tileUrl(apiKey, window.devicePixelRatio > 1 ? 2 : 1), { maxZoom: MAX_ZOOM }).addTo(map);

  // Стили Leaflet по умолчанию (серая рамка, 26–30 px) перекрываются под карточки сайта
  const zoomControl = L.control
    .zoom({ position: "topright", zoomInTitle: "Приблизить", zoomOutTitle: "Отдалить" })
    .addTo(map);
  zoomControl.getContainer()?.classList.add("border-0!", "rounded-xl!", "shadow-md", "overflow-hidden");
  zoomControl.getContainer()?.querySelectorAll("a").forEach((button) => {
    button.classList.add(
      "size-9!",
      "leading-9!",
      "rounded-none!",
      "border-foreground/10!",
      "text-foreground!",
      "hover:bg-accent-soft!",
      "focus-visible:outline-2",
      "focus-visible:-outline-offset-2",
      "focus-visible:outline-accent",
    );
  });
  new YandexLogo({ position: "bottomleft" }).addTo(map);
  const attribution = L.control
    .attribution({ position: "bottomright", prefix: false })
    .addAttribution(
      `© Яндекс · <a class="text-inherit! underline underline-offset-2" href="${YANDEX_TERMS_URL}" target="_blank" rel="noopener noreferrer">Условия использования</a>`,
    )
    .addTo(map);
  // Отступ уводит строку от скругления угла обёртки (28 px). В одну строку она помещается рядом
  // с логотипом (88 px) от ширины карты 20rem; на более узкой карте переносится, а не наезжает
  // на него. Ширина — от контейнера карты: родитель строки в Leaflet сжимается по содержимому.
  attribution
    .getContainer()
    ?.classList.add("mr-4!", "mb-2!", "rounded-md", "px-2!", "@max-xs:max-w-40", "text-foreground/80!");

  return map;
}

/** Leaflet следит только за окном — при любом изменении контейнера пересчитываем размер карты */
export function watchMapSize(map: L.Map, container: HTMLElement): () => void {
  const resizeObserver = new ResizeObserver(() => map.invalidateSize());
  resizeObserver.observe(container);
  return () => resizeObserver.disconnect();
}
