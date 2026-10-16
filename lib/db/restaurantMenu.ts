import type Database from "better-sqlite3";
import { RESTAURANT_MENU_SLOTS, type MenuSlotState, type RestaurantMenuSlot } from "@/lib/restaurantMenu";

/**
 * PDF-меню ресторана (таблица restaurant_menu_slots): единственный писатель. Соединение — параметр, модуль НЕ ИМПОРТИРУЕТ
 * `@/lib/db`. Сайт и админка читают через lib/restaurant.ts. Это не `documents`: меню изолировано от юридических
 * документов (lib/db/documents.ts этим модулем не затрагивается), общая только проверка и приём файла.
 *
 * Правила записи:
 * - позиций три, фиксированные; строка позиции появляется при первой загрузке и не исчезает. Позиция без файла —
 *   `content IS NULL`. Публикации отдельным флагом нет: позиция с файлом показывается, без файла — нет;
 * - `revision` позиции — монотонный счётчик: загрузка, замена и удаление растят его на единицу, он НЕ откатывается после
 *   удаления. Каждая запись присылает версию, с которой открыт экран (для пустой позиции — 0): не совпала — `stale`, ничего
 *   не пишется, ответ несёт актуальное состояние;
 * - замена — один UPDATE: содержимое, размер, хэш и версия меняются вместе; адрес не меняется, старая версия не хранится.
 *   Любой отказ (версия, формат, размер, сбой записи) оставляет прежний файл — до записи файл принят и проверен целиком;
 * - размер `bytes` — фактическая длина файла (ограничение таблицы это проверяет).
 */

interface SlotRow {
  slot: RestaurantMenuSlot;
  revision: number;
  bytes: number | null;
  updated_at: string;
}

const toState = (slot: RestaurantMenuSlot, row: SlotRow | undefined): MenuSlotState =>
  row ? { slot, revision: row.revision, bytes: row.bytes, updatedAt: row.bytes === null ? null : row.updated_at } : { slot, revision: 0, bytes: null, updatedAt: null };

/** Состояние всех трёх позиций (без содержимого файлов) */
export function readMenuSlots(database: Database.Database): MenuSlotState[] {
  const rows = database.prepare("SELECT slot, revision, bytes, updated_at FROM restaurant_menu_slots").all() as SlotRow[];
  return RESTAURANT_MENU_SLOTS.map((slot) => toState(slot, rows.find((row) => row.slot === slot)));
}

export function readMenuSlot(database: Database.Database, slot: RestaurantMenuSlot): MenuSlotState {
  const row = database.prepare("SELECT slot, revision, bytes, updated_at FROM restaurant_menu_slots WHERE slot = ?").get(slot) as SlotRow | undefined;
  return toState(slot, row);
}

/** Хэш и размер загруженного файла — для проверки ETag до чтения содержимого; позиции без файла нет */
export function readMenuHead(database: Database.Database, slot: RestaurantMenuSlot): { sha256: string; bytes: number } | null {
  return (
    (database.prepare("SELECT sha256, bytes FROM restaurant_menu_slots WHERE slot = ? AND content IS NOT NULL").get(slot) as
      | { sha256: string; bytes: number }
      | undefined) ?? null
  );
}

export interface MenuFile {
  content: Buffer;
  sha256: string;
  bytes: number;
}

/** Файл позиции; без файла — null. Содержимое читает только выдача */
export function readMenuFile(database: Database.Database, slot: RestaurantMenuSlot): MenuFile | null {
  return (
    (database.prepare("SELECT content, sha256, bytes FROM restaurant_menu_slots WHERE slot = ? AND content IS NOT NULL").get(slot) as MenuFile | undefined) ??
    null
  );
}

export type MenuWrite = { ok: true; state: MenuSlotState } | { ok: false; error: "stale" | "empty"; state: MenuSlotState };

/** Загрузить файл в пустую позицию или заменить файл позиции: одна операция, версия сверяется под блокировкой записи */
export function putMenuFile(
  database: Database.Database,
  slot: RestaurantMenuSlot,
  expectedRevision: number,
  input: { content: Buffer; sha256: string }
): MenuWrite {
  return database
    .transaction((): MenuWrite => {
      const current = readMenuSlot(database, slot);
      if (current.revision !== expectedRevision) return { ok: false, error: "stale", state: current };
      database
        .prepare(
          `INSERT INTO restaurant_menu_slots (slot, revision, content, bytes, sha256, updated_at)
           VALUES (@slot, 1, @content, @bytes, @sha256, strftime('%Y-%m-%d %H:%M:%f', 'now'))
           ON CONFLICT(slot) DO UPDATE SET
             revision = revision + 1, content = @content, bytes = @bytes, sha256 = @sha256,
             updated_at = strftime('%Y-%m-%d %H:%M:%f', 'now')`
        )
        .run({ slot, content: input.content, bytes: input.content.length, sha256: input.sha256 });
      return { ok: true, state: readMenuSlot(database, slot) };
    })
    .immediate();
}

/** Удалить файл позиции: содержимое очищается, версия растёт и остаётся; удалять нечего — `empty` (версия не растёт) */
export function deleteMenuFile(database: Database.Database, slot: RestaurantMenuSlot, expectedRevision: number): MenuWrite {
  return database
    .transaction((): MenuWrite => {
      const current = readMenuSlot(database, slot);
      if (current.revision !== expectedRevision) return { ok: false, error: "stale", state: current };
      if (current.bytes === null) return { ok: false, error: "empty", state: current };
      database
        .prepare(
          `UPDATE restaurant_menu_slots SET content = NULL, bytes = NULL, sha256 = NULL, revision = revision + 1,
             updated_at = strftime('%Y-%m-%d %H:%M:%f', 'now') WHERE slot = ?`
        )
        .run(slot);
      return { ok: true, state: readMenuSlot(database, slot) };
    })
    .immediate();
}
