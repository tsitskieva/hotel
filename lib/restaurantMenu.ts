/**
 * PDF-меню ресторана: фиксированные позиции и публичные адреса. Чистый модуль — без базы и Node-API: ключи позиций
 * знают сервер, браузер (админка) и проверки. Хранение — таблица `restaurant_menu_slots` (lib/db/restaurantMenu.ts), не
 * `documents`: меню не попадает ни в «Документы» страницы «Гостям», ни в админку реквизитов, ни в лимит юридических
 * документов. Общая с ними только инфраструктура файла (lib/documentFile.ts, lib/documentUpload.ts, lib/documentApi.ts).
 *
 * Позиций ровно три; какие из них есть у отеля и как называются, задаёт студия (config/restaurant.config.ts), владелец
 * позиции не заводит. Публичный адрес держится за ключом позиции и не меняется при замене файла.
 */

export const RESTAURANT_MENU_SLOTS = ["main", "breakfast", "bar"] as const;
export type RestaurantMenuSlot = (typeof RESTAURANT_MENU_SLOTS)[number];

export const isMenuSlot = (value: unknown): value is RestaurantMenuSlot =>
  typeof value === "string" && (RESTAURANT_MENU_SLOTS as readonly string[]).includes(value);

/** Публичный адрес файла: `/restaurant/menu/<slot>.pdf`; имя проверяется до обращения к базе */
export const MENU_URL_PREFIX = "/restaurant/menu/";
export const MENU_FILE_NAME = /^(main|breakfast|bar)\.pdf$/;
export const menuUrl = (slot: RestaurantMenuSlot): string => `${MENU_URL_PREFIX}${slot}.pdf`;

/** Состояние позиции для админки: версия есть всегда (0 — позицию ещё не трогали), файл — когда загружен */
export interface MenuSlotState {
  slot: RestaurantMenuSlot;
  revision: number;
  /** Размер файла, байт; null — файла нет */
  bytes: number | null;
  updatedAt: string | null;
}
