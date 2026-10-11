import type Database from "better-sqlite3";
import type { HotelContacts } from "@/types";

/**
 * Строка контактов отеля (таблица hotel_contacts) ⇄ HotelContacts. Соединение — параметр: модуль
 * читает и перенос при открытии базы (lib/db/hotelContactsHandoff.ts), поэтому он НЕ ИМПОРТИРУЕТ
 * `@/lib/db` (цикл импортов на пустой базе — задача 19). Сайт читает через getHotelContacts()
 * (lib/hotelContacts.ts), а не отсюда.
 *
 * Читаются только публичные колонки — ровно то, что уходит в браузер; id и updated_at сюда не
 * попадают. Пустая часть адреса хранится как NULL, а наружу отдаётся "" — так её понимают
 * потребители PostalAddress.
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
