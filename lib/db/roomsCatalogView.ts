import { db } from "@/lib/db";
import { parseCatalogViewSetting, type CatalogViewSetting } from "@/lib/roomsCatalogView";

/**
 * Настройка владельца «Вид каталога по умолчанию» (`/rooms`): одна строка общей таблицы настроек
 * `site_settings`, значение — JSON-строка `"auto" | "list" | "grid"`. Своей таблицы и миграции нет:
 * строки нет, значение повреждено или неизвестно — «Автоматически». Чтение никогда не падает, чтобы
 * страница каталога не зависела от мусора в одной настройке. Категории, публикацию и продажу
 * запись не трогает.
 */
const KEY = "rooms.catalog_view";

export function getRoomsCatalogViewSetting(): CatalogViewSetting {
  const row = db.prepare("SELECT value FROM site_settings WHERE key = ?").get(KEY) as { value: string } | undefined;
  if (!row) return parseCatalogViewSetting(undefined);
  try {
    return parseCatalogViewSetting(JSON.parse(row.value));
  } catch {
    return parseCatalogViewSetting(undefined);
  }
}

export function setRoomsCatalogViewSetting(setting: CatalogViewSetting): void {
  db.prepare(
    `INSERT INTO site_settings (key, value) VALUES (?, ?)
     ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')`
  ).run(KEY, JSON.stringify(setting));
}
