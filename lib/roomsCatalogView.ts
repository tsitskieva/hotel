/**
 * Вид каталога `/rooms`: «Список» (широкие горизонтальные карточки) или «Сетка» (две карточки в ряд).
 * Чистые правила без React и базы — их читают страница, каталог, админка и проверка.
 *
 * Два независимых источника:
 * - настройка владельца (`CatalogViewSetting`, хранится в `site_settings`) — только начальный вид;
 * - выбор гостя (`CatalogView`, `sessionStorage` вкладки) — приоритетнее настройки, пока вкладка жива.
 *
 * «Автоматически» считает категории публичного каталога целиком — опубликованные и в продаже
 * (`getActiveRooms`), до поиска, фильтров и проверки дат: фильтры раскладку не переключают.
 */

export type CatalogView = "list" | "grid";
export type CatalogViewSetting = CatalogView | "auto";

export const CATALOG_VIEWS: readonly CatalogView[] = ["list", "grid"];
export const CATALOG_VIEW_SETTINGS: readonly CatalogViewSetting[] = ["auto", "list", "grid"];

/** Значение по умолчанию: нет настройки, пустая строка или мусор в базе */
export const DEFAULT_CATALOG_VIEW_SETTING: CatalogViewSetting = "auto";

/** С этого числа категорий «Автоматически» выбирает сетку; меньше — список */
export const AUTO_GRID_MIN_ROOMS = 4;

/** Ключ выбора гостя в `sessionStorage` (не `localStorage`: выбор заканчивается вместе с вкладкой) */
export const CATALOG_VIEW_STORAGE_KEY = "panorama.roomsView";

export function isCatalogView(value: unknown): value is CatalogView {
  return value === "list" || value === "grid";
}

export function isCatalogViewSetting(value: unknown): value is CatalogViewSetting {
  return value === "auto" || isCatalogView(value);
}

/** Значение настройки из базы или запроса → допустимое; всё непонятное — «Автоматически» */
export function parseCatalogViewSetting(value: unknown): CatalogViewSetting {
  return isCatalogViewSetting(value) ? value : DEFAULT_CATALOG_VIEW_SETTING;
}

/** Выбор гостя из `sessionStorage` → вид или null (нет выбора, мусор) */
export function parseGuestCatalogView(value: string | null | undefined): CatalogView | null {
  return isCatalogView(value) ? value : null;
}

/** Начальный вид: явная настройка владельца или, при «Автоматически», по числу категорий каталога */
export function resolveCatalogDefaultView(setting: CatalogViewSetting, roomsCount: number): CatalogView {
  if (setting !== "auto") return setting;
  return roomsCount >= AUTO_GRID_MIN_ROOMS ? "grid" : "list";
}

/** Итоговый вид: выбор гостя в этой вкладке, иначе начальный */
export function effectiveCatalogView(guest: CatalogView | null, defaultView: CatalogView): CatalogView {
  return guest ?? defaultView;
}
