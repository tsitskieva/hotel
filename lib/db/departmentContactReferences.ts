import type Database from "better-sqlite3";
import { leisureConfig } from "@/config/things-to-do.config";
import { restaurantDepartmentIds } from "@/config/restaurant.config";

/**
 * Кто ссылается на контакт подразделения (hotel_department_contacts) — защита удаления. Удалить контакт,
 * на который что-то ссылается, нельзя: ответ `in_use` с названиями потребителей. Проверка идёт в той же
 * транзакции, что и удаление (lib/db/hotelDepartmentContacts.ts, `deleteDepartmentContact`).
 *
 * Контакты НЕ зависят от разделов, которые на них ссылаются: реестр — список описаний, а не импорт чужих
 * таблиц. Описание бывает двух видов:
 * - `column` — колонка другой таблицы хранит id контакта. Таблицы или колонки пока нет (раздел не
 *   выложен, откат на код без него) — ссылки нет, проверка её пропускает, а не падает;
 * - `ids` — студийная привязка живёт не в базе, а в конфиге: функция отдаёт id контактов, которые
 *   раздел использует прямо сейчас.
 *
 * ПОДКЛЮЧЕНИЕ РАЗДЕЛА (например, «Ресторан»): одна запись в DEPARTMENT_CONTACT_REFERENCES ниже и больше
 * ничего в этом модуле. Контракт чтения для раздела — lib/hotelDepartmentContacts.ts
 * (`getResolvedDepartmentChannels`).
 */

export type DepartmentContactReference =
  | { kind: "column"; table: string; column: string; label: string }
  | { kind: "ids"; label: string; ids: () => readonly number[] };

/**
 * Потребители контактов подразделений — общий расширяемый реестр, раздел добавляет себя одной записью.
 * - «Чем заняться»: студийная привязка «экскурсий с гидом» (`leisureConfig.guideDepartmentId`) — привязанный контакт удалить
 *   нельзя, пока привязка не снята в конфиге.
 * - «Ресторан»: студийная привязка живёт в конфиге страницы (`config/restaurant.config.ts`, `contact.departmentId`), поэтому
 *   `kind: "ids"`; привязка не назначена — пустой список, ничто не мешает удалению.
 */
export const DEPARTMENT_CONTACT_REFERENCES: readonly DepartmentContactReference[] = [
  {
    kind: "ids",
    label: "Экскурсии с гидом («Чем заняться»)",
    ids: () => (leisureConfig.guideDepartmentId === null ? [] : [leisureConfig.guideDepartmentId]),
  },
  { kind: "ids", label: "Страница «Ресторан» (настройка студии)", ids: () => restaurantDepartmentIds() },
];

/** Только имена вида `restaurant_settings` / `contact_id`: они подставляются в запрос, а не передаются параметром */
const IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]*$/;

function hasColumn(database: Database.Database, table: string, column: string): boolean {
  const exists = database.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").pluck().get(table);
  if (!exists) return false;
  const columns = database.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
  return columns.some((c) => c.name === column);
}

/**
 * Названия потребителей, которые используют контакт `id` (пусто — не используется). Вызывать внутри
 * транзакции удаления: между проверкой и удалением ссылка не успеет появиться.
 */
export function departmentContactUsedBy(
  database: Database.Database,
  id: number,
  references: readonly DepartmentContactReference[] = DEPARTMENT_CONTACT_REFERENCES
): string[] {
  const labels: string[] = [];
  for (const reference of references) {
    if (reference.kind === "ids") {
      if (reference.ids().includes(id)) labels.push(reference.label);
      continue;
    }
    if (!IDENTIFIER.test(reference.table) || !IDENTIFIER.test(reference.column)) {
      throw new Error(`[contacts] недопустимое имя в реестре ссылок на контакты: ${reference.table}.${reference.column}`);
    }
    if (!hasColumn(database, reference.table, reference.column)) continue;
    const used = database.prepare(`SELECT 1 FROM ${reference.table} WHERE ${reference.column} = ? LIMIT 1`).get(id);
    if (used) labels.push(reference.label);
  }
  return labels;
}
