import type Database from "better-sqlite3";
import { phoneKey } from "@/lib/phone";

/**
 * Находит гостя по контакту или создаёт его; имя и написание контакта обновляются на те, что в
 * записываемой брони. Возвращает id гостя.
 *
 * Соединение передаётся параметром, и модуль не импортирует `@/lib/db`: функцию вызывает
 * миграция во время инициализации самого singleton'а lib/db. Пока она жила в guests.ts рядом
 * с запросами через `db`, получался цикл lib/db.ts → migrate.ts → guests.ts → lib/db.ts —
 * та же ловушка, что уронила первый запуск (lib/db/firstRun.ts, задача 19).
 */
export function upsertGuest(
  database: Database.Database,
  guest: { fullName: string; contact: string }
): number {
  const row = database
    .prepare(
      `INSERT INTO guests (full_name, contact, contact_key)
       VALUES (@fullName, @contact, @contactKey)
       ON CONFLICT (contact_key) DO UPDATE SET
         full_name = excluded.full_name,
         contact = excluded.contact,
         updated_at = datetime('now')
       RETURNING id`
    )
    .get({ ...guest, contactKey: phoneKey(guest.contact) }) as { id: number };
  return row.id;
}
