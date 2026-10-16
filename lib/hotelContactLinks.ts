import type { HotelContacts } from "@/types";

/**
 * Ссылки из контактов отеля (HotelContacts). Без базы и без зависимостей: модуль читают и серверные
 * компоненты, и клиентские. Хранятся данные (имя Telegram, номер WhatsApp, точка), а ссылки
 * строятся здесь — одно правило на весь сайт.
 */

/** tel: из номера в любом написании: остаются «+» и цифры */
export function telHref(phone: string): string {
  return `tel:${phone.replace(/[^+\d]/g, "")}`;
}

/** Как имя Telegram показывается на сайте: «@panorama_hotel» */
export function telegramHandle(username: string): string {
  return `@${username}`;
}

export function telegramHref(username: string): string {
  return `https://t.me/${username}`;
}

/** wa.me принимает номер только цифрами, без «+» */
export function whatsappHref(phone: string): string {
  return `https://wa.me/${phone.replace(/\D/g, "")}`;
}

/** Масштаб ссылки на точку в Яндекс Картах, если у отеля нет ссылки на карточку объекта */
const POINT_LINK_ZOOM = 17;

/**
 * Ссылка на точку в Яндекс Картах: центр карты (ll) и метка (pt) — долгота, затем широта, как
 * требует формат ссылок Яндекс Карт.
 */
export function coordinatesMapUrl({ lat, lng }: { lat: number; lng: number }): string {
  return `https://yandex.ru/maps/?ll=${lng},${lat}&z=${POINT_LINK_ZOOM}&pt=${lng},${lat}`;
}

/**
 * Куда ведут «отель на карте», «Построить маршрут» и адрес-ссылка: карточка объекта, если она
 * указана, иначе точка из координат. Нет ни того, ни другого — null, ссылки нет.
 */
export function hotelMapUrl(contacts: Pick<HotelContacts, "yandexPlaceUrl" | "coordinates">): string | null {
  if (contacts.yandexPlaceUrl) return contacts.yandexPlaceUrl;
  return contacts.coordinates ? coordinatesMapUrl(contacts.coordinates) : null;
}

/**
 * Мессенджер отеля для связи (контакты hotel_contacts): Telegram и WhatsApp. Это НЕ соцсети отеля — страницы отеля в
 * соцсетях (ВКонтакте, канал Telegram, MAX, …) ведёт отдельный список (lib/hotelSocialLinks.ts): личный Telegram для связи
 * и канал отеля могут отличаться, поэтому один в другой не переносится.
 */
export interface HotelMessengerLink {
  key: "telegram" | "whatsapp";
  /** Название мессенджера — подпись для скринридера и ключ значка (socialIcons) */
  label: string;
  href: string;
}

/** Мессенджеры отеля в постоянном порядке; канала без значения нет в списке */
export function hotelMessengerLinks(contacts: Pick<HotelContacts, "telegram" | "whatsapp">): HotelMessengerLink[] {
  const links: HotelMessengerLink[] = [];
  if (contacts.telegram) links.push({ key: "telegram", label: "Telegram", href: telegramHref(contacts.telegram) });
  if (contacts.whatsapp) links.push({ key: "whatsapp", label: "WhatsApp", href: whatsappHref(contacts.whatsapp) });
  return links;
}
