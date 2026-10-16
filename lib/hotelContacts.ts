import { revalidatePath } from "next/cache";
import { db } from "@/lib/db";
import {
  readHotelContactsForAdmin,
  readHotelContactsRow,
  rowToHotelContacts,
  writeHotelContacts,
  writeHotelPoint,
  type HotelContactsEdit,
  type HotelContactsForAdmin,
  type HotelContactsWrite,
  type HotelPointWrite,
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
 * Сохранить основную форму контактов (значения уже проверены checkHotelContactsEdit) и обновить сайт. Точка на карте
 * сюда не входит — её ставит saveHotelPoint; район и прежнее поле VK не затрагиваются.
 *
 * Контакты стоят на каждой странице — в шапке, подвале, на 404 — а часть страниц собрана заранее
 * (`/legal/details`, `/info/*`, `/_not-found`): без сброса они показывали бы старые данные до
 * следующей сборки. Поэтому после записи сбрасывается весь кеш страниц (`revalidatePath("/",
 * "layout")`): страницы пересобираются при следующем визите, новая сборка не нужна. Остальные
 * страницы и так собираются на каждый запрос, письма читают базу при отправке, карта на главной
 * берёт точку из базы при следующем показе.
 */
export function saveHotelContacts(edit: HotelContactsEdit, expectedUpdatedAt: string): HotelContactsWrite {
  const result = writeHotelContacts(db, edit, expectedUpdatedAt);
  if (result.ok) revalidatePath("/", "layout");
  return result;
}

/** Сохранить только точку отеля (null — убрать) и обновить сайт: карты на главной, «Об отеле» и в «Контактах» берут её из базы */
export function saveHotelPoint(coordinates: { lat: number; lng: number } | null, expectedUpdatedAt: string): HotelPointWrite {
  const result = writeHotelPoint(db, coordinates, expectedUpdatedAt);
  if (result.ok) revalidatePath("/", "layout");
  return result;
}
