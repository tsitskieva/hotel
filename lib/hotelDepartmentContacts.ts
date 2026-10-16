import { revalidatePath } from "next/cache";
import { db } from "@/lib/db";
import {
  createDepartmentContact,
  deleteDepartmentContact,
  readDepartmentContact,
  readDepartmentContacts,
  reorderDepartmentContacts,
  updateDepartmentContact,
  type DepartmentContactsSnapshot,
  type DepartmentContactsWrite,
} from "@/lib/db/hotelDepartmentContacts";
import {
  resolveDepartmentChannels,
  type DepartmentContactLookup,
  type ResolvedDepartmentChannels,
} from "@/lib/departmentChannels";
import type { DepartmentContactValue } from "@/lib/departmentContactFields";
import { getHotelContacts } from "@/lib/hotelContacts";
import type { DepartmentContact } from "@/types";

/**
 * Контакты подразделений — чтение для сайта и админки и запись с обновлением сайта. Таблица и правила —
 * lib/db/hotelDepartmentContacts.ts; контакты отеля — lib/hotelContacts.ts (это отдельная сущность).
 *
 * КОНТРАКТ ДЛЯ РАЗДЕЛОВ, КОТОРЫЕ ССЫЛАЮТСЯ НА ПОДРАЗДЕЛЕНИЕ (например, «Ресторан»):
 * 1. Привязка — студийная настройка раздела: id контакта (number | null). Не название: название меняется.
 * 2. Читать только `getResolvedDepartmentChannels(id)` — он собирает каналы связи (телефон → основной
 *    телефон, почта → основная почта, мессенджеры — глобальные) и часов работы не отдаёт.
 * 3. Свой второй телефон у раздела не заводится. Часы подразделения не заменяют расписание раздела.
 * 4. Чтобы удаление используемого контакта отказывало, раздел добавляет себя в
 *    DEPARTMENT_CONTACT_REFERENCES (lib/db/departmentContactReferences.ts).
 */

/** Список в порядке показа и его версия — для админки */
export function getDepartmentContactsSnapshot(): DepartmentContactsSnapshot {
  return readDepartmentContacts(db);
}

/** Контакты для публичной страницы: пустой список — секции нет */
export function getDepartmentContacts(): DepartmentContact[] {
  return readDepartmentContacts(db).contacts;
}

/** Найти контакт по id для раздела-потребителя; часы работы не отдаются */
export function getDepartmentContactLookup(id: number | null | undefined): DepartmentContactLookup {
  if (id === null || id === undefined) return { status: "not_assigned" };
  const contact = readDepartmentContact(db, id);
  if (!contact) return { status: "missing", id };
  return { status: "found", contact: { id: contact.id, name: contact.name, phone: contact.phone, email: contact.email } };
}

/** Каналы связи раздела: подразделение → основной контакт отеля (см. lib/departmentChannels.ts) */
export function getResolvedDepartmentChannels(id: number | null | undefined): ResolvedDepartmentChannels {
  return resolveDepartmentChannels(getDepartmentContactLookup(id), getHotelContacts());
}

/** После любой записи страница контактов собирается заново (она и так `force-dynamic`, сброс — на случай кеша) */
function refreshSite(result: DepartmentContactsWrite): DepartmentContactsWrite {
  if (result.ok) revalidatePath("/contacts");
  return result;
}

export function saveNewDepartmentContact(value: DepartmentContactValue, version: string): DepartmentContactsWrite {
  return refreshSite(createDepartmentContact(db, value, version));
}

export function saveDepartmentContactPatch(id: number, patch: Partial<DepartmentContactValue>, version: string): DepartmentContactsWrite {
  return refreshSite(updateDepartmentContact(db, id, patch, version));
}

export function removeDepartmentContact(id: number, version: string): DepartmentContactsWrite {
  return refreshSite(deleteDepartmentContact(db, id, version));
}

export function saveDepartmentContactsOrder(ids: readonly number[], version: string): DepartmentContactsWrite {
  return refreshSite(reorderDepartmentContacts(db, ids, version));
}
