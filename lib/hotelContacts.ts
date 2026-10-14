import { revalidatePath } from "next/cache";
import { db } from "@/lib/db";
import {
  readHotelContactsForAdmin,
  readHotelContactsRow,
  rowToHotelContacts,
  writeHotelContacts,
  type HotelContactsForAdmin,
  type HotelContactsWrite,
} from "@/lib/db/hotelContacts";
import type { HotelContacts } from "@/types";

/**
 * Контакты и расположение отеля — единственный источник для сайта, писем и страницы реквизитов
 * (таблица hotel_contacts). Серверные компоненты и модули зовут эту функцию; клиентские получают
 * тот же объект через HotelContactsProvider (useHotelContacts). Из конфига эти данные не читают:
 * там лежат только исходные значения для переноса (hotelContactsSeed).
 *
 * Строку создаёт перенос при открытии базы (lib/db/hotelContactsHandoff.ts), удалить её нечем.
 * Нет строки — база в непредусмотренном состоянии: громкая ошибка, а не сайт без телефона.
 */
export function getHotelContacts(): HotelContacts {
  const row = readHotelContactsRow(db);
  if (!row) {
    throw new Error(
      "[contacts] в базе нет контактов отеля (hotel_contacts пуста) — перенос из конфига не выполнен, см. lib/db/hotelContactsHandoff.ts"
    );
  }
  return rowToHotelContacts(row);
}

/** Контакты для редактора в админке — с версией строки, которую форма пришлёт при сохранении */
export function getHotelContactsForAdmin(): HotelContactsForAdmin {
  const data = readHotelContactsForAdmin(db);
  if (!data) throw new Error("[contacts] в базе нет контактов отеля (hotel_contacts пуста)");
  return data;
}

/**
 * Сохранить контакты владельца, включая точку на карте (значения уже проверены checkHotelContacts),
 * и обновить сайт.
 *
 * Контакты стоят на каждой странице — в шапке, подвале, на 404 — а часть страниц собрана заранее
 * (`/legal/details`, `/info/*`, `/_not-found`): без сброса они показывали бы старые данные до
 * следующей сборки. Поэтому после записи сбрасывается весь кеш страниц (`revalidatePath("/",
 * "layout")`): страницы пересобираются при следующем визите, новая сборка не нужна. Остальные
 * страницы и так собираются на каждый запрос, письма читают базу при отправке, карта на главной
 * берёт точку из базы при следующем показе.
 */
export function saveHotelContacts(contacts: HotelContacts, expectedUpdatedAt: string): HotelContactsWrite {
  const result = writeHotelContacts(db, contacts, expectedUpdatedAt);
  if (result.ok) revalidatePath("/", "layout");
  return result;
}
