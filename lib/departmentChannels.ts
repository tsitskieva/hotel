import { hotelMessengerLinks, telHref, type HotelMessengerLink } from "@/lib/hotelContactLinks";
import type { HotelContacts } from "@/types";

/**
 * Каналы связи подразделения для раздела, который на него ссылается (например, «Ресторан»). Чистый модуль,
 * без базы: читает и сервер, и проверки.
 *
 * Отвечает ТОЛЬКО за каналы связи. Часы работы контакта подразделения сюда не попадают ни в каком виде —
 * это текст для страницы контактов, а не расписание: расписания ресторана и завтрака — структурированные
 * настройки его раздела, запасного расписания из контактов у них нет.
 *
 * Привязка раздела к подразделению — студийная настройка (id контакта), не выбор владельца. Id стабильный,
 * переименование контакта его не меняет.
 */

/** Только то, что нужно для каналов: без часов работы */
export interface DepartmentChannelSource {
  id: number;
  name: string;
  phone: string | null;
  email: string | null;
}

/**
 * Что нашлось по id:
 * - `not_assigned` — раздел контакт не назначил (id не задан);
 * - `missing` — id задан, а контакта с таким id нет (удалён в обход защиты, чужая база, опечатка в настройке);
 * - `found` — контакт есть.
 */
export type DepartmentContactLookup =
  | { status: "not_assigned" }
  | { status: "missing"; id: number }
  | { status: "found"; contact: DepartmentChannelSource };

/** `source` — откуда значение: у подразделения или основной контакт отеля */
export interface ResolvedPhone {
  value: string;
  href: string;
  source: "department" | "hotel";
}

export interface ResolvedEmail {
  value: string;
  href: string;
  source: "department" | "hotel";
}

export interface ResolvedDepartmentChannels {
  /** Как нашёлся контакт — раздел может записать в журнал неверную привязку (`missing`) */
  lookup: DepartmentContactLookup["status"];
  /**
   * Действие «Позвонить»: телефон подразделения, иначе основной телефон отеля. Нет ни того, ни другого —
   * null, кнопки нет. Почтой звонок не подменяется никогда.
   */
  phone: ResolvedPhone | null;
  /** Почта подразделения, иначе основная почта отеля. Самостоятельный канал, а не замена телефону */
  email: ResolvedEmail | null;
  /**
   * Действие «Написать в мессенджер»: существующий глобальный источник мессенджеров отеля (Telegram,
   * WhatsApp; страница ВКонтакте мессенджером не считается). У подразделений своих мессенджеров нет.
   * Пусто — кнопки нет.
   */
  messengers: HotelMessengerLink[];
}

const filled = (value: string | null | undefined): value is string => typeof value === "string" && value.trim() !== "";

export function resolveDepartmentChannels(
  lookup: DepartmentContactLookup,
  hotel: Pick<HotelContacts, "phone" | "email" | "telegram" | "whatsapp">
): ResolvedDepartmentChannels {
  const contact = lookup.status === "found" ? lookup.contact : null;

  let phone: ResolvedPhone | null = null;
  if (contact && filled(contact.phone)) phone = { value: contact.phone, href: telHref(contact.phone), source: "department" };
  else if (filled(hotel.phone)) phone = { value: hotel.phone, href: telHref(hotel.phone), source: "hotel" };

  let email: ResolvedEmail | null = null;
  if (contact && filled(contact.email)) email = { value: contact.email, href: `mailto:${contact.email}`, source: "department" };
  else if (filled(hotel.email)) email = { value: hotel.email, href: `mailto:${hotel.email}`, source: "hotel" };

  const messengers = hotelMessengerLinks(hotel);

  return { lookup: lookup.status, phone, email, messengers };
}
