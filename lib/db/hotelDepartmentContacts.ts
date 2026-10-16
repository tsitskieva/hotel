import type Database from "better-sqlite3";
import {
  DEPARTMENT_CONTACT_REFERENCES,
  departmentContactUsedBy,
  type DepartmentContactReference,
} from "@/lib/db/departmentContactReferences";
import { DEPARTMENT_CONTACTS_MAX } from "@/lib/departmentContactLimits";
import { NEED_CHANNEL_ERROR, type DepartmentContactField, type DepartmentContactValue } from "@/lib/departmentContactFields";
import type { DepartmentContact } from "@/types";

/**
 * Контакты подразделений (таблица hotel_department_contacts): единственный писатель. Соединение — параметр,
 * модуль НЕ ИМПОРТИРУЕТ `@/lib/db` (как остальные модули записи, которые зовут и проверки на временных базах).
 * Сайт и админка читают через lib/hotelDepartmentContacts.ts.
 *
 * Правила записи, одни для всех четырёх операций:
 * - операция — одна транзакция BEGIN IMMEDIATE: проверка версии, правил и запись не разделены, две вкладки
 *   или два процесса идут строго по очереди, вторая видит первую;
 * - версия списка (`hotel_department_contacts_state.revision`) растёт на единицу при каждой записи, которая
 *   что-то изменила. Операция присылает версию, с которой открыт экран: не совпала — `stale`, ничего не
 *   пишется. Любая отказная операция возвращает актуальный список и версию (`contacts`, `version`), чтобы
 *   экран мог показать правду, не теряя того, что пользователь успел ввести;
 * - предел числа контактов (DEPARTMENT_CONTACTS_MAX) проверяется внутри транзакции создания: две гонки на
 *   последнее место дают одно создание и один `limit_reached`;
 * - удалить контакт, на который кто-то ссылается (departmentContactUsedBy), нельзя — `in_use` и названия
 *   потребителей; проверка и удаление в одной транзакции;
 * - порядок — полный список id, совпадающий с составом ровно (иначе состав изменился — `stale`). Значения
 *   sort_order меняются в два прохода, чтобы уникальность не мешала перестановке.
 *
 * Ничего из этого не трогает hotel_contacts: основная форма контактов и этот список независимы.
 */

export interface DepartmentContactsSnapshot {
  contacts: DepartmentContact[];
  /** Версия списка; растёт при каждой изменившей записи */
  version: string;
}

interface Row {
  id: number;
  name: string;
  phone: string | null;
  email: string | null;
  hours: string | null;
}

const toContact = (row: Row): DepartmentContact => ({
  id: row.id,
  name: row.name,
  phone: row.phone,
  email: row.email,
  hours: row.hours,
});

/** Список в порядке показа и его версия; нет строки версии — «0» */
export function readDepartmentContacts(database: Database.Database): DepartmentContactsSnapshot {
  const rows = database
    .prepare("SELECT id, name, phone, email, hours FROM hotel_department_contacts ORDER BY sort_order, id")
    .all() as Row[];
  const revision = database.prepare("SELECT revision FROM hotel_department_contacts_state WHERE id = 1").pluck().get() as number | undefined;
  return { contacts: rows.map(toContact), version: String(revision ?? 0) };
}

/** Один контакт по id; нет — undefined */
export function readDepartmentContact(database: Database.Database, id: number): DepartmentContact | undefined {
  const row = database.prepare("SELECT id, name, phone, email, hours FROM hotel_department_contacts WHERE id = ?").get(id) as Row | undefined;
  return row ? toContact(row) : undefined;
}

function bumpRevision(database: Database.Database): void {
  database
    .prepare("INSERT INTO hotel_department_contacts_state (id, revision) VALUES (1, 1) ON CONFLICT(id) DO UPDATE SET revision = revision + 1")
    .run();
}

export type DepartmentContactsWrite =
  | ({ ok: true; id?: number } & DepartmentContactsSnapshot)
  | ({ ok: false; error: "stale" | "not_found" | "limit_reached" } & DepartmentContactsSnapshot)
  | ({ ok: false; error: "invalid_fields"; fields: Partial<Record<DepartmentContactField, string>> } & DepartmentContactsSnapshot)
  | ({ ok: false; error: "in_use"; usedBy: string[] } & DepartmentContactsSnapshot);

/** Добавить контакт в конец списка */
export function createDepartmentContact(
  database: Database.Database,
  value: DepartmentContactValue,
  expectedVersion: string
): DepartmentContactsWrite {
  return database
    .transaction((): DepartmentContactsWrite => {
      const current = readDepartmentContacts(database);
      if (current.version !== expectedVersion) return { ok: false, error: "stale", ...current };
      if (current.contacts.length >= DEPARTMENT_CONTACTS_MAX) return { ok: false, error: "limit_reached", ...current };
      if (!value.phone && !value.email) {
        return { ok: false, error: "invalid_fields", fields: { channel: NEED_CHANNEL_ERROR }, ...current };
      }
      const next = (database.prepare("SELECT COALESCE(MAX(sort_order), -1) + 1 FROM hotel_department_contacts").pluck().get() as number) ?? 0;
      const id = database
        .prepare(
          "INSERT INTO hotel_department_contacts (name, phone, email, hours, sort_order) VALUES (@name, @phone, @email, @hours, @sort) RETURNING id"
        )
        .pluck()
        .get({ ...value, sort: next }) as number;
      bumpRevision(database);
      return { ok: true, id, ...readDepartmentContacts(database) };
    })
    .immediate();
}

/**
 * Изменить присланные поля контакта. Правило «нужен телефон или почта» проверяется по итоговой записи:
 * очистить единственный канал нельзя. Правка, ничего не изменившая, версию не растит.
 */
export function updateDepartmentContact(
  database: Database.Database,
  id: number,
  patch: Partial<DepartmentContactValue>,
  expectedVersion: string
): DepartmentContactsWrite {
  return database
    .transaction((): DepartmentContactsWrite => {
      const current = readDepartmentContacts(database);
      if (current.version !== expectedVersion) return { ok: false, error: "stale", ...current };
      const existing = current.contacts.find((contact) => contact.id === id);
      if (!existing) return { ok: false, error: "not_found", ...current };
      const merged: DepartmentContactValue = {
        name: patch.name ?? existing.name,
        phone: patch.phone === undefined ? existing.phone : patch.phone,
        email: patch.email === undefined ? existing.email : patch.email,
        hours: patch.hours === undefined ? existing.hours : patch.hours,
      };
      if (!merged.phone && !merged.email) {
        return { ok: false, error: "invalid_fields", fields: { channel: NEED_CHANNEL_ERROR }, ...current };
      }
      if (
        merged.name === existing.name &&
        merged.phone === existing.phone &&
        merged.email === existing.email &&
        merged.hours === existing.hours
      ) {
        return { ok: true, id, ...current };
      }
      database
        .prepare("UPDATE hotel_department_contacts SET name = @name, phone = @phone, email = @email, hours = @hours, updated_at = datetime('now') WHERE id = @id")
        .run({ ...merged, id });
      bumpRevision(database);
      return { ok: true, id, ...readDepartmentContacts(database) };
    })
    .immediate();
}

/** Удалить контакт; используемый другим разделом — отказ `in_use` */
export function deleteDepartmentContact(
  database: Database.Database,
  id: number,
  expectedVersion: string,
  references: readonly DepartmentContactReference[] = DEPARTMENT_CONTACT_REFERENCES
): DepartmentContactsWrite {
  return database
    .transaction((): DepartmentContactsWrite => {
      const current = readDepartmentContacts(database);
      if (current.version !== expectedVersion) return { ok: false, error: "stale", ...current };
      if (!current.contacts.some((contact) => contact.id === id)) return { ok: false, error: "not_found", ...current };
      const usedBy = departmentContactUsedBy(database, id, references);
      if (usedBy.length > 0) return { ok: false, error: "in_use", usedBy, ...current };
      database.prepare("DELETE FROM hotel_department_contacts WHERE id = ?").run(id);
      bumpRevision(database);
      return { ok: true, ...readDepartmentContacts(database) };
    })
    .immediate();
}

/** Новый порядок: полный список id ровно из текущего состава */
export function reorderDepartmentContacts(
  database: Database.Database,
  ids: readonly number[],
  expectedVersion: string
): DepartmentContactsWrite {
  return database
    .transaction((): DepartmentContactsWrite => {
      const current = readDepartmentContacts(database);
      if (current.version !== expectedVersion) return { ok: false, error: "stale", ...current };
      const known = current.contacts.map((contact) => contact.id);
      const sameSet = ids.length === known.length && new Set(ids).size === ids.length && ids.every((id) => known.includes(id));
      if (!sameSet) return { ok: false, error: "stale", ...current };
      if (ids.every((id, index) => id === known[index])) return { ok: true, ...current };
      // Два прохода: уникальный sort_order не даёт поменять два значения местами «на лету»
      database.prepare("UPDATE hotel_department_contacts SET sort_order = -id").run();
      const set = database.prepare("UPDATE hotel_department_contacts SET sort_order = ? WHERE id = ?");
      ids.forEach((id, index) => set.run(index, id));
      bumpRevision(database);
      return { ok: true, ...readDepartmentContacts(database) };
    })
    .immediate();
}
