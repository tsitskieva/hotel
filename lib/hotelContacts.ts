import { db } from "@/lib/db";
import { readHotelContactsRow, rowToHotelContacts } from "@/lib/db/hotelContacts";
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
