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

/**
 * Первая и единственная строка. Вызывать в транзакции записи, когда строки ещё нет. `legacyVkUrl` — прежняя страница
 * ВКонтакте из конфига: пишется в устаревшую колонку vk_url ТОЛЬКО для одноразового переноса в список соцсетей
 * (lib/db/hotelSocialLinksHandoff.ts); сайт эту колонку не читает, а запись контактов не трогает.
 */
export function insertHotelContactsRow(database: Database.Database, row: HotelContactsRow, legacyVkUrl: string | null = null): void {
  database
    .prepare(`INSERT INTO hotel_contacts (id, ${COLUMNS.join(", ")}, vk_url) VALUES (1, ${COLUMNS.map((c) => `@${c}`).join(", ")}, @legacy_vk_url)`)
    .run({ ...row, legacy_vk_url: legacyVkUrl });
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

export type HotelContactsWrite = { ok: true; updatedAt: string } | { ok: false; error: "stale" | "not_found" };

/**
 * Редактируемые поля основной формы. НЕ входят: точка на карте (ставится отдельным действием, writeHotelPoint), район
 * (поле убрано из админки, значение и колонка сохраняются как есть), прежнее поле VK (hotel_contacts.vk_url) и версия.
 */
export interface HotelContactsEdit {
  phone: string;
  email: string;
  telegram: string | null;
  whatsapp: string | null;
  address: { postalCode: string; city: string; street: string };
  yandexPlaceUrl: string | null;
}

const EDIT_COLUMNS = ["phone", "email", "telegram", "whatsapp", "address_postal_code", "address_city", "address_street", "yandex_place_url"] as const;

function editToRow(edit: HotelContactsEdit) {
  return {
    phone: edit.phone,
    email: edit.email,
    telegram: edit.telegram,
    whatsapp: edit.whatsapp,
    address_postal_code: orNull(edit.address.postalCode),
    address_city: orNull(edit.address.city),
    address_street: edit.address.street,
    yandex_place_url: edit.yandexPlaceUrl,
  };
}

const NEW_VERSION = "strftime('%Y-%m-%d %H:%M:%f', 'now')";

/**
 * Сохранить основную форму контактов одним UPDATE в транзакции BEGIN IMMEDIATE. `expectedUpdatedAt` — версия, с которой
 * открыта форма: строку успели изменить (другая вкладка, другой администратор, сохранение точки) — отказ `stale`, ничего
 * не пишется. Пишутся ТОЛЬКО поля формы (EDIT_COLUMNS): точка, район и прежнее поле VK остаются как в базе, поэтому
 * устаревшая вкладка не может вернуть старые координаты. Новая версия — момент записи с миллисекундами.
 */
export function writeHotelContacts(database: Database.Database, edit: HotelContactsEdit, expectedUpdatedAt: string): HotelContactsWrite {
  const row = editToRow(edit);
  return database
    .transaction((): HotelContactsWrite => {
      const current = database.prepare("SELECT updated_at FROM hotel_contacts WHERE id = 1").pluck().get() as string | undefined;
      if (current === undefined) return { ok: false, error: "not_found" };
      if (current !== expectedUpdatedAt) return { ok: false, error: "stale" };
      const updatedAt = database
        .prepare(`UPDATE hotel_contacts SET ${EDIT_COLUMNS.map((c) => `${c} = @${c}`).join(", ")}, updated_at = ${NEW_VERSION} WHERE id = 1 RETURNING updated_at`)
        .pluck()
        .get(row) as string;
      return { ok: true, updatedAt };
    })
    .immediate();
}

export type HotelPointWrite =
  | { ok: true; updatedAt: string; coordinates: { lat: number; lng: number } | null }
  | { ok: false; error: "stale" | "not_found" };

/**
 * Сохранить ТОЛЬКО точку отеля (широта и долгота, null — убрать). Та же версия строки и та же защита, что у формы:
 * строку изменили после открытия экрана — `stale`, ничего не пишется. Остальные поля не читаются и не пишутся, поэтому
 * несохранённая форма в браузере не затрагивается, а новая версия, которую получает экран, ничего чужого не скрывает:
 * она выросла только от изменения координат.
 */
export function writeHotelPoint(
  database: Database.Database,
  coordinates: { lat: number; lng: number } | null,
  expectedUpdatedAt: string
): HotelPointWrite {
  return database
    .transaction((): HotelPointWrite => {
      const current = database.prepare("SELECT updated_at FROM hotel_contacts WHERE id = 1").pluck().get() as string | undefined;
      if (current === undefined) return { ok: false, error: "not_found" };
      if (current !== expectedUpdatedAt) return { ok: false, error: "stale" };
      const updatedAt = database
        .prepare(`UPDATE hotel_contacts SET latitude = @lat, longitude = @lng, updated_at = ${NEW_VERSION} WHERE id = 1 RETURNING updated_at`)
        .pluck()
        .get({ lat: coordinates?.lat ?? null, lng: coordinates?.lng ?? null }) as string;
      return { ok: true, updatedAt, coordinates };
    })
    .immediate();
}
