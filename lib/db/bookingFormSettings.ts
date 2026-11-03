import { siteConfig } from "@/config/site.config";
import { db } from "@/lib/db";
import { listActiveServices } from "@/lib/db/services";
import {
  BOOKING_MAX_ROOMS_KEY,
  parseFormMode,
  parseHiddenCategories,
  parseMaxRooms,
  visibleInBookingForm,
  type BookingFormMode,
  type BookingFormSettings,
} from "@/lib/bookingFormSettings";
import type { ServiceCategoryKey } from "@/lib/serviceCategories";
import type { ServiceRecord } from "@/types";

/**
 * Настройки формы заявки: строки общей таблицы `site_settings`, значения — JSON, своей таблицы и миграции нет (как у
 * вида каталога, lib/db/roomsCatalogView.ts). Строки нет или значение повреждено — умолчание; чтение не падает. Ключи
 * отдельные: две вкладки, меняющие разные настройки, не затирают друг друга. Код до этого шага их не читает.
 */
const KEYS = {
  maxRooms: BOOKING_MAX_ROOMS_KEY,
  mode: "booking.form_mode",
  hiddenCategories: "booking.form_hidden_categories",
} as const;

function readSetting(key: string): unknown {
  const row = db.prepare("SELECT value FROM site_settings WHERE key = ?").get(key) as { value: string } | undefined;
  if (!row) return undefined;
  try {
    return JSON.parse(row.value);
  } catch {
    return undefined;
  }
}

function writeSetting(key: string, value: unknown): void {
  db.prepare(
    `INSERT INTO site_settings (key, value) VALUES (?, ?)
     ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')`
  ).run(key, JSON.stringify(value));
}

/** Предел номеров в заявке с сайта. Умолчание — из данных отеля. Администратора он не ограничивает */
export function getMaxRoomsPerRequest(): number {
  return parseMaxRooms(readSetting(KEYS.maxRooms), siteConfig.booking.maxRoomsPerRequest);
}

export function getBookingFormSettings(): BookingFormSettings {
  return {
    maxRooms: getMaxRoomsPerRequest(),
    mode: parseFormMode(readSetting(KEYS.mode)),
    hiddenCategories: parseHiddenCategories(readSetting(KEYS.hiddenCategories)),
  };
}

export function setMaxRoomsPerRequest(maxRooms: number): void {
  writeSetting(KEYS.maxRooms, maxRooms);
}

export function setBookingFormMode(mode: BookingFormMode): void {
  writeSetting(KEYS.mode, mode);
}

/** Показ одной категории. Чтение и запись списка — одной транзакцией: одновременное переключение другой категории не теряется */
export function setBookingFormCategoryShown(category: ServiceCategoryKey, shown: boolean): void {
  db.transaction(() => {
    const hidden = parseHiddenCategories(readSetting(KEYS.hiddenCategories)).filter((key) => key !== category);
    writeSetting(KEYS.hiddenCategories, shown ? hidden : [...hidden, category]);
  }).immediate();
}

/**
 * Услуги, которые форма заявки показывает гостю. Сервер принимает заявку и с услугой из скрытой категории: это
 * настоящая услуга по настоящей цене, а вкладка могла быть открыта до скрытия. Отказ — только у снятой с предложения.
 */
export function listBookingFormServices(): ServiceRecord[] {
  const { hiddenCategories } = getBookingFormSettings();
  return listActiveServices().filter((service) => visibleInBookingForm(service, hiddenCategories));
}
