import { hotelMessengerLinks, telHref, type HotelMessengerLink } from "@/lib/hotelContactLinks";
import { legalRequisiteColumns, legalRequisiteLayout } from "@/lib/legal";
import type {
  ContactsHowToGetKind,
  ContactsPageSection,
  DepartmentContact,
  HotelContacts,
  ImageAsset,
  LegalDetails,
  LocationDistance,
} from "@/types";
import type { SocialNetworkLink } from "@/lib/socialPlatforms";

export { CONTACT_LABELS, COPY_MESSAGES } from "@/lib/contactsLabels";

/**
 * Что показывает страница /contacts: чистая сборка вида из студийного содержимого (siteConfig.contactsPage),
 * контактов отеля, контактов подразделений, общего списка соцсетей и реквизитов организации. Без базы и без React —
 * правила «нет данных — нет секции» проверяет `npm run check:contacts-page`.
 *
 * Правила:
 * - две карточки: «Связаться с отелем» (телефон, почта, мессенджеры для связи) и «Адрес и соцсети» (адрес, ссылки к карте
 *   и маршруту, страницы отеля в соцсетях). Нет значения — нет строки, нет ни одного значения — нет карточки;
 * - соцсети — страницы отеля из общего списка (hotel_social_links, lib/hotelSocialLinks.ts) в порядке владельца;
 *   Telegram и WhatsApp для связи — мессенджеры карточки связи, соцсетями не считаются и в неё не подставляются;
 * - «Показать на карте ↓» — только если карта есть (точка и ключ тайлов); «Построить маршрут» — если есть куда вести
 *   (карточка в Яндекс Картах или точка);
 * - подразделения: название, часы (если заданы) и каналы как есть, без выдуманного расписания;
 * - реквизиты — те же значения, что на /guests (lib/legal.ts): до трёх логических колонок, только заполненные поля;
 * - «Как добраться» со страницы убрано: данные (`contactsPage.howToGet`) и `resolveHowToGetItems` сохранены, но в вид не входят.
 */

export const HOW_TO_GET_MAX = 3;

const filled = (value: string | null | undefined): value is string => typeof value === "string" && value.trim() !== "";

export interface ContactsLinkValue {
  value: string;
  href: string;
}

/** Правая карточка: телефон, почта и мессенджеры для связи (Telegram и WhatsApp из контактов отеля) */
export interface ContactsConnectView {
  phone: ContactsLinkValue | null;
  email: ContactsLinkValue | null;
  messengers: HotelMessengerLink[];
}

/** Левая карточка: адрес с действиями и страницы отеля в соцсетях */
export interface ContactsPlaceView {
  /** Адрес здания: «город, улица и дом» и район строкой ниже; нет улицы — нет адреса, а с ним и ссылок к карте */
  address: { line: string; district: string } | null;
  /** Карта на странице есть (точка и ключ тайлов): у адреса есть «Показать на карте ↓» */
  hasMap: boolean;
  /** «Построить маршрут»: карточка в Яндекс Картах или точка; нет ни того, ни другого — действия нет */
  routeUrl: string | null;
  socials: SocialNetworkLink[];
}

export interface ContactsHowToGetItemView {
  kind: ContactsHowToGetKind;
  title: string;
  text: string;
  image?: ImageAsset;
}

export interface ContactsDepartmentView {
  id: number;
  name: string;
  phone: ContactsLinkValue | null;
  /** Дополнительный канал: показывается компактной ссылкой внутри записи */
  email: ContactsLinkValue | null;
  hours: string | null;
}

/** Колонка блока «Реквизиты»: заголовок (если значение есть) и строки «подпись — значение» под ним */
export interface ContactsRequisitesColumn {
  title: string | null;
  rows: { label: string; value: string }[];
}

export interface ContactsRequisitesView {
  /** Левая колонка: юридический адрес с подписью (под логотипом отеля); null — адрес не указан */
  address: { label: string; value: string } | null;
  /** Центральная колонка: название юридического лица — заголовок, ниже ИНН, ОГРН/ОГРНИП, КПП; null — нет ни названия, ни номеров */
  entity: ContactsRequisitesColumn | null;
  /** Правая колонка: название банка — заголовок, ниже расчётный и корреспондентский счета, БИК; null — банковских полей нет */
  bank: ContactsRequisitesColumn | null;
  /** Текст для «Скопировать реквизиты»: «Название: значение» по заполненным полям, группы разделены пустой строкой */
  copyText: string;
}

export interface ContactsView {
  connect: ContactsConnectView | null;
  place: ContactsPlaceView | null;
  departments: { heading: string; items: ContactsDepartmentView[] } | null;
  requisites: ContactsRequisitesView | null;
}

export interface ContactsViewInput {
  page: ContactsPageSection;
  contacts: HotelContacts;
  departments: DepartmentContact[];
  /** Страницы отеля в соцсетях из общего списка, в порядке владельца */
  socialLinks: SocialNetworkLink[];
  /** Реквизиты организации из общего источника (`getLegalDetails()`); null — реквизитов нет */
  legal: LegalDetails | null;
  /** `hotelMapUrl(contacts)` */
  mapUrl: string | null;
  tilesApiKey: string;
}

/** «Город, улица и дом» — полный адрес для карточки; район отдельной строкой */
export function addressView(address: HotelContacts["address"]): { line: string; district: string } | null {
  const street = address.street.trim();
  if (!street) return null;
  const city = address.city.trim();
  return { line: city ? `${city}, ${street}` : street, district: address.district.trim() };
}

/** Подставить время и способ из ориентира; нет ориентира, а подстановка есть — null */
export function fillHowToText(template: string, distance: LocationDistance | undefined): string | null {
  const hasPlaceholder = /\{(time|mode)\}/.test(template);
  if (hasPlaceholder && !distance) return null;
  const text = template.replace(/\{time\}/g, distance?.time ?? "").replace(/\{mode\}/g, distance?.mode ?? "");
  return text.replace(/\s+/g, " ").trim() || null;
}

/**
 * Пункты «Как добраться» из студийного содержимого и ориентиров расположения. Страница /contacts их больше не показывает,
 * правило сохранено вместе с данными, чтобы секцию можно было вернуть без переписывания.
 */
export function resolveHowToGetItems(page: ContactsPageSection, distances: LocationDistance[]): ContactsHowToGetItemView[] {
  const items: ContactsHowToGetItemView[] = [];
  for (const item of page.howToGet.items) {
    if (!filled(item.title) || !filled(item.text)) continue;
    const distance = item.distanceLabel ? distances.find((entry) => entry.label === item.distanceLabel) : undefined;
    const text = fillHowToText(item.text, distance);
    if (!text) continue;
    const resolved: ContactsHowToGetItemView = { kind: item.kind, title: item.title.trim(), text };
    if (item.image && filled(item.image.src) && filled(item.image.alt)) resolved.image = item.image;
    items.push(resolved);
    if (items.length === HOW_TO_GET_MAX) break;
  }
  return items;
}

const linkValue = (value: string | null, href: (v: string) => string): ContactsLinkValue | null =>
  filled(value) ? { value, href: href(value) } : null;

const mailHref = (value: string) => `mailto:${value}`;

/** Подпись страницы отеля в соцсети: публичный канал Telegram отличается от личного Telegram для связи именем (как в подвале) */
const socialPageLink = (link: SocialNetworkLink): SocialNetworkLink =>
  link.platform === "telegram" ? { ...link, label: "Telegram-канал" } : link;

export function buildContactsView(input: ContactsViewInput): ContactsView {
  const { page, contacts, departments, socialLinks, legal, mapUrl, tilesApiKey } = input;

  const phone = linkValue(contacts.phone, telHref);
  const email = linkValue(contacts.email, mailHref);
  const messengers = hotelMessengerLinks(contacts);
  const connect: ContactsConnectView | null = phone || email || messengers.length > 0 ? { phone, email, messengers } : null;

  const address = addressView(contacts.address);
  const place: ContactsPlaceView | null =
    address || socialLinks.length > 0
      ? {
          address,
          hasMap: Boolean(contacts.coordinates && tilesApiKey.trim()),
          routeUrl: mapUrl,
          socials: socialLinks.map(socialPageLink),
        }
      : null;

  const departmentItems: ContactsDepartmentView[] = departments
    .filter((contact) => filled(contact.name) && (filled(contact.phone) || filled(contact.email)))
    .map((contact) => ({
      id: contact.id,
      name: contact.name,
      phone: linkValue(contact.phone, telHref),
      email: linkValue(contact.email, mailHref),
      hours: filled(contact.hours) ? contact.hours : null,
    }));

  const layout = legal ? legalRequisiteLayout(legal) : null;
  const bankName = layout?.bank.find((row) => row.label === "Банк") ?? null;
  const entityColumn: ContactsRequisitesColumn | null =
    layout && (layout.organization || layout.registration.length > 0)
      ? { title: layout.organization?.value ?? null, rows: layout.registration }
      : null;
  const bankColumn: ContactsRequisitesColumn | null =
    layout && layout.bank.length > 0 ? { title: bankName?.value ?? null, rows: layout.bank.filter((row) => row !== bankName) } : null;
  // Колонка из одного заголовка без строк — тоже колонка (название банка без счетов не теряется)
  const requisites: ContactsRequisitesView | null =
    legal && layout && (layout.address || entityColumn || bankColumn)
      ? {
          address: layout.address,
          entity: entityColumn,
          bank: bankColumn,
          // Состав и порядок текста копирования — прежние: организация и адрес, регистрационные данные, банк
          copyText: legalRequisiteColumns(legal)
            .map((block) => block.map((row) => `${row.label}: ${row.value}`).join("\n"))
            .join("\n\n"),
        }
      : null;

  return {
    connect,
    place,
    departments: departmentItems.length > 0 ? { heading: page.departments.heading, items: departmentItems } : null,
    requisites,
  };
}
