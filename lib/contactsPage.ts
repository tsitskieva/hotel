import { hotelMessengerLinks, telHref, type HotelMessengerLink } from "@/lib/hotelContactLinks";
import type {
  ContactsHowToGetKind,
  ContactsPageSection,
  DepartmentContact,
  HotelContacts,
  ImageAsset,
  LocationDistance,
} from "@/types";
import type { SocialNetworkLink } from "@/lib/socialPlatforms";

/**
 * Что показывает страница /contacts: чистая сборка вида из студийного содержимого (siteConfig.contactsPage),
 * контактов отеля, контактов подразделений и ориентиров `location.distances`. Без базы и без React — правила
 * «нет данных — нет секции» проверяет `npm run check:contacts-page`.
 *
 * Правила:
 * - основные контакты: телефон, почта, мессенджеры (Telegram и WhatsApp), адрес. Нет значения — нет карточки;
 * - соцсети — страницы отеля из общего списка (hotel_social_links, lib/hotelSocialLinks.ts) в заданном владельцем порядке,
 *   пустой список — секции нет; Telegram и WhatsApp для связи — в карточке мессенджеров, соцсетями не считаются;
 * - «Как добраться»: до трёх пунктов; пункт, у которого в тексте есть подстановка `{time}` / `{mode}`, а
 *   ориентира нет, не показывается — цифру не выдумываем;
 * - ориентиры расположения — все из общего источника (`location.distances`), без ограничения числа и без копий в конфиге;
 * - карточка адреса ведёт к карте («Показать на карте ↓»), только если карта есть;
 * - карта — только при точке отеля и ключе тайлов; иначе остаются адрес и ссылка на маршрут.
 */

export const HOW_TO_GET_MAX = 3;

const filled = (value: string | null | undefined): value is string => typeof value === "string" && value.trim() !== "";

export interface ContactsLinkValue {
  value: string;
  href: string;
}

export interface ContactsMainView {
  phone: ContactsLinkValue | null;
  email: ContactsLinkValue | null;
  /** Telegram и WhatsApp из контактов отеля */
  messengers: HotelMessengerLink[];
  /** Адрес здания: «город, улица и дом» и район строкой ниже */
  address: { line: string; district: string } | null;
  /** Карта на странице есть (точка и ключ тайлов): карточка адреса показывает «Показать на карте ↓» */
  hasMap: boolean;
  /** Внешний маршрут: запасное действие карточки адреса, когда карта не загрузилась */
  routeUrl: string | null;
}

export interface ContactsLocationView {
  eyebrow: string;
  heading: string;
  text: string;
  landmarks: LocationDistance[];
  address: { line: string; district: string } | null;
  routeUrl: string | null;
  map: { apiKey: string; center: { lat: number; lng: number }; zoom: number } | null;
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
  email: ContactsLinkValue | null;
  hours: string | null;
}

export interface ContactsView {
  main: ContactsMainView;
  hasMain: boolean;
  location: ContactsLocationView | null;
  howToGet: { heading: string; intro: string; items: ContactsHowToGetItemView[] } | null;
  departments: { heading: string; intro: string; items: ContactsDepartmentView[] } | null;
  socials: { heading: string; intro: string; links: SocialNetworkLink[] } | null;
}

export interface ContactsViewInput {
  page: ContactsPageSection;
  contacts: HotelContacts;
  departments: DepartmentContact[];
  /** Страницы отеля в соцсетях из общего списка, в порядке владельца */
  socialLinks: SocialNetworkLink[];
  distances: LocationDistance[];
  /** `hotelMapUrl(contacts)` */
  mapUrl: string | null;
  tilesApiKey: string;
  mapZoom: number;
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

function resolveHowToGet(input: ContactsViewInput): { view: ContactsView["howToGet"] } {
  const { page, distances } = input;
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
  if (items.length === 0) return { view: null };
  return { view: { heading: page.howToGet.heading, intro: page.howToGet.intro, items } };
}

const linkValue = (value: string | null, href: (v: string) => string): ContactsLinkValue | null =>
  filled(value) ? { value, href: href(value) } : null;

export function buildContactsView(input: ContactsViewInput): ContactsView {
  const { page, contacts, departments, socialLinks, distances, mapUrl, tilesApiKey, mapZoom } = input;

  const apiKey = tilesApiKey.trim();
  const hasMap = Boolean(contacts.coordinates && apiKey);
  const main: ContactsMainView = {
    phone: linkValue(contacts.phone, telHref),
    email: linkValue(contacts.email, (value) => `mailto:${value}`),
    messengers: hotelMessengerLinks(contacts),
    address: addressView(contacts.address),
    hasMap,
    routeUrl: mapUrl,
  };
  const hasMain = Boolean(main.phone || main.email || main.messengers.length > 0 || main.address);

  const { view: howToGet } = resolveHowToGet(input);

  // Все ориентиры из общего источника: названия и время не копируются в конфиг страницы
  const landmarks = [...distances];
  const map = contacts.coordinates && apiKey ? { apiKey, center: contacts.coordinates, zoom: mapZoom } : null;
  const text = page.location.text.trim();
  const location: ContactsLocationView | null =
    text || landmarks.length > 0 || main.address || mapUrl || map
      ? {
          eyebrow: page.location.eyebrow,
          heading: page.location.heading,
          text,
          landmarks,
          address: main.address,
          routeUrl: mapUrl,
          map,
        }
      : null;

  const departmentItems: ContactsDepartmentView[] = departments
    .filter((contact) => filled(contact.name) && (filled(contact.phone) || filled(contact.email)))
    .map((contact) => ({
      id: contact.id,
      name: contact.name,
      phone: linkValue(contact.phone, telHref),
      email: linkValue(contact.email, (value) => `mailto:${value}`),
      hours: filled(contact.hours) ? contact.hours : null,
    }));

  return {
    main,
    hasMain,
    location,
    howToGet,
    departments: departmentItems.length > 0 ? { heading: page.departments.heading, intro: page.departments.intro, items: departmentItems } : null,
    socials: socialLinks.length > 0 ? { heading: page.socials.heading, intro: page.socials.intro, links: socialLinks } : null,
  };
}

/** Названия карточек основных контактов и действий в них — системные подписи страницы */
export const CONTACT_LABELS = {
  phone: "Телефон",
  email: "Email",
  messengers: "Мессенджеры",
  address: "Адрес",
  call: "Позвонить",
  write: "Написать",
} as const;
