import type Database from "better-sqlite3";
import type { HotelContacts } from "@/types";

/**
 * Строка контактов отеля (таблица hotel_contacts) ⇄ HotelContacts. Соединение — параметр: модуль
 * читает и перенос при открытии базы (lib/db/hotelContactsHandoff.ts), поэтому он НЕ ИМПОРТИРУЕТ
 * `@/lib/db` (цикл импортов на пустой базе — задача 19). Сайт читает через getHotelContacts()
 * (lib/hotelContacts.ts), а не отсюда.
 *
 * Читаются только публичные колонки — ровно то, что уходит в браузер; id и updated_at сюда не
 * попадают (updated_at — только версия строки для редактора, readHotelContactsForAdmin). Пустая
 * часть адреса хранится как NULL, а наружу отдаётся "" — так её понимают потребители PostalAddress.
 */

export interface HotelContactsRow {
  phone: string;
  email: string;
  telegram: string | null;
  whatsapp: string | null;
  vk_url: string | null;
  address_postal_code: string | null;
  address_city: string | null;
  address_street: string;
  address_district: string | null;
  latitude: number | null;
  longitude: number | null;
  yandex_place_url: string | null;
}

const COLUMNS: (keyof HotelContactsRow)[] = [
  "phone",
  "email",
  "telegram",
  "whatsapp",
  "vk_url",
  "address_postal_code",
  "address_city",
  "address_street",
  "address_district",
  "latitude",
  "longitude",
  "yandex_place_url",
];

export function readHotelContactsRow(database: Database.Database): HotelContactsRow | undefined {
  return database.prepare(`SELECT ${COLUMNS.join(", ")} FROM hotel_contacts WHERE id = 1`).get() as
    | HotelContactsRow
    | undefined;
}

export function rowToHotelContacts(row: HotelContactsRow): HotelContacts {
  return {
    phone: row.phone,
    email: row.email,
    telegram: row.telegram,
    whatsapp: row.whatsapp,
    vkUrl: row.vk_url,
    address: {
      postalCode: row.address_postal_code ?? "",
      city: row.address_city ?? "",
      street: row.address_street,
      district: row.address_district ?? "",
    },
    coordinates: row.latitude !== null && row.longitude !== null ? { lat: row.latitude, lng: row.longitude } : null,
    yandexPlaceUrl: row.yandex_place_url,
  };
}

const orNull = (value: string) => (value.trim() === "" ? null : value);

export function hotelContactsToRow(contacts: HotelContacts): HotelContactsRow {
  return {
    phone: contacts.phone,
    email: contacts.email,
    telegram: contacts.telegram,
    whatsapp: contacts.whatsapp,
    vk_url: contacts.vkUrl,
    address_postal_code: orNull(contacts.address.postalCode),
    address_city: orNull(contacts.address.city),
    address_street: contacts.address.street,
    address_district: orNull(contacts.address.district),
    latitude: contacts.coordinates?.lat ?? null,
    longitude: contacts.coordinates?.lng ?? null,
    yandex_place_url: contacts.yandexPlaceUrl,
  };
}

/** Совпадают ли две строки по всем публичным колонкам */
export function sameHotelContactsRow(a: HotelContactsRow, b: HotelContactsRow): boolean {
  return COLUMNS.every((column) => a[column] === b[column]);
}

/** Первая и единственная строка. Вызывать в транзакции записи, когда строки ещё нет */
export function insertHotelContactsRow(database: Database.Database, row: HotelContactsRow): void {
  database
    .prepare(`INSERT INTO hotel_contacts (id, ${COLUMNS.join(", ")}) VALUES (1, ${COLUMNS.map((c) => `@${c}`).join(", ")})`)
    .run(row);
}

/** Контакты для редактора в админке и версия строки, с которой форма открыта */
export interface HotelContactsForAdmin {
  contacts: HotelContacts;
  /** updated_at строки: форма присылает его обратно, запись сверяет (writeHotelContacts) */
  updatedAt: string;
}

export function readHotelContactsForAdmin(database: Database.Database): HotelContactsForAdmin | undefined {
  const row = database.prepare(`SELECT ${COLUMNS.join(", ")}, updated_at FROM hotel_contacts WHERE id = 1`).get() as
    | (HotelContactsRow & { updated_at: string })
    | undefined;
  return row ? { contacts: rowToHotelContacts(row), updatedAt: row.updated_at } : undefined;
}

/** Что меняет владелец: всё, кроме точки на карте — её меняет отдельный выбор точки */
export type HotelContactsEdit = Omit<HotelContacts, "coordinates">;

/** Колонки, которые пишет редактор. latitude и longitude не пишутся никогда */
const EDIT_COLUMNS = COLUMNS.filter((column) => column !== "latitude" && column !== "longitude");

export type HotelContactsWrite = { ok: true; updatedAt: string } | { ok: false; error: "stale" | "not_found" };

/**
 * Сохранить контакты владельца одним UPDATE в транзакции BEGIN IMMEDIATE. `expectedUpdatedAt` —
 * версия, с которой открыта форма: строку успели изменить (другая вкладка, другой администратор) —
 * отказ `stale`, ничего не пишется, чужие правки не затираются. Новая версия — момент записи
 * с миллисекундами, чтобы два сохранения подряд не получили одну версию. Точка на карте
 * (latitude, longitude) не меняется. Значения — уже проверенные checkHotelContactsEdit.
 */
export function writeHotelContacts(
  database: Database.Database,
  contacts: HotelContactsEdit,
  expectedUpdatedAt: string
): HotelContactsWrite {
  const row = hotelContactsToRow({ ...contacts, coordinates: null });
  return database
    .transaction((): HotelContactsWrite => {
      const current = database.prepare("SELECT updated_at FROM hotel_contacts WHERE id = 1").pluck().get() as string | undefined;
      if (current === undefined) return { ok: false, error: "not_found" };
      if (current !== expectedUpdatedAt) return { ok: false, error: "stale" };
      const updatedAt = database
        .prepare(
          `UPDATE hotel_contacts SET ${EDIT_COLUMNS.map((c) => `${c} = @${c}`).join(", ")},
             updated_at = strftime('%Y-%m-%d %H:%M:%f', 'now')
           WHERE id = 1 RETURNING updated_at`
        )
        .pluck()
        .get(Object.fromEntries(EDIT_COLUMNS.map((c) => [c, row[c]]))) as string;
      return { ok: true, updatedAt };
    })
    .immediate();
}
