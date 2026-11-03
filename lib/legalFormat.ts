import type { LegalDetails, PostalAddress } from "@/types";

/** Чистые форматы реквизитов и адреса: без базы, ими пользуются и lib/legal.ts, и подстановки документов */

/**
 * Полный почтовый вид адреса здания: «000000, Город, ул. Центральная, 18».
 *
 * Собирается из того же адреса отеля (HotelContacts.address), который «Расположение» и контакты
 * в подвале показывают коротко. Пустые части выпадают — у отеля без индекса адрес не начнётся
 * с запятой.
 */
export function formatPostalAddress(address: PostalAddress): string {
  return [address.postalCode, address.city, address.street].map((part) => part.trim()).filter(Boolean).join(", ");
}

/** Наименование с формой: «ООО «Панорама»», «ИП Иванов Иван Иванович». */
export function legalName(legal: LegalDetails): string {
  return `${legal.formShort} ${legal.name}`.trim();
}

/** Основной государственный номер: у ООО — ОГРН, у ИП — ОГРНИП. Подпись идёт вместе со значением. */
export function primaryStateNumber(legal: LegalDetails): { label: string; value: string } {
  return legal.form === "company"
    ? { label: "ОГРН", value: legal.ogrn }
    : { label: "ОГРНИП", value: legal.ogrnip };
}
