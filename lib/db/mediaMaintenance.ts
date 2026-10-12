import type Database from "better-sqlite3";
import { hasLiveBackupLease } from "@/lib/db/mediaLifecycle";
import { MEDIA_URL_PREFIX } from "@/lib/media/limits";

/**
 * Операции уборки, которых нет в жизненном цикле M1 (задача C7, M3): файл без строки. Остальное —
 * пометка, корзина, физическое удаление строки с файлом, аренда копии — делает lib/db/mediaLifecycle.ts,
 * здесь только то, что ему не хватало. Отдельным модулем: lib/db/mediaLifecycle.ts и реестр ссылок
 * не меняются, а запись и проверка идут по тем же правилам — одна транзакция BEGIN IMMEDIATE.
 *
 * Модуль не импортирует `@/lib/db`: соединение — параметр (правило задачи 19).
 */

export type OrphanFileResult = "deleted" | "has_row" | "backup_lease";

/** Адрес файла загрузки в таблице media */
export const mediaPathOfFile = (fileName: string): string => `${MEDIA_URL_PREFIX}${fileName}`;

/**
 * Удалить файл, у которого нет строки media. Решение принимается под блокировкой записи базы:
 * загрузка кладёт файл на место и пишет строку одной такой же транзакцией (lib/media/upload.ts), поэтому
 * здесь файл без строки — не «загрузка, которая ещё не дописала строку», а настоящая сирота (сбой
 * процесса между шагами). Возраст файла и временные метки для этого вывода не нужны; живая аренда
 * копии удаление запрещает. `removeFile` бросил — ничего не удалено, ошибка идёт вызывающему.
 */
export function deleteOrphanMediaFile(
  database: Database.Database,
  fileName: string,
  removeFile: (fileName: string) => void,
  clock?: { now?: string }
): OrphanFileResult {
  return database
    .transaction((): OrphanFileResult => {
      if (hasLiveBackupLease(database, clock)) return "backup_lease";
      if (database.prepare("SELECT 1 FROM media WHERE path = ? LIMIT 1").get(mediaPathOfFile(fileName)) !== undefined) return "has_row";
      removeFile(fileName);
      return "deleted";
    })
    .immediate();
}

/** Есть ли строка media с таким адресом (для отчёта без изменений; решает только deleteOrphanMediaFile) */
export function hasMediaRowForFile(database: Database.Database, fileName: string): boolean {
  return database.prepare("SELECT 1 FROM media WHERE path = ? LIMIT 1").get(mediaPathOfFile(fileName)) !== undefined;
}

/**
 * База обновлена до жизненного цикла загрузок (M1/M2): есть нужные колонки и таблица аренды. Скрипты
 * обслуживания открывают базу напрямую, без миграций, — на непереведённой базе они отказывают,
 * а не переводят её молча
 */
export function maintenanceSchemaProblem(database: Database.Database): string | null {
  const columns = new Set((database.prepare("PRAGMA table_info(media)").all() as { name: string }[]).map((c) => c.name));
  const missing = ["orphaned_at", "trashed_at", "width", "height", "bytes", "mime"].filter((c) => !columns.has(c));
  const lease = database.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'media_lease'").get() !== undefined;
  if (columns.size === 0 || missing.length > 0 || !lease) {
    return (
      "база ещё не обновлена до версии с загрузкой изображений" +
      (missing.length > 0 ? ` (нет колонок media: ${missing.join(", ")})` : "") +
      (lease ? "" : " (нет таблицы media_lease)") +
      ". Обновите её обычным запуском сайта или npm run db:ensure-admin и повторите."
    );
  }
  return null;
}
