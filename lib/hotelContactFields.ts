import { z } from "zod";
import { HOTEL_CONTACT_LIMITS } from "@/lib/hotelContactLimits";
import { parseGuestPhone } from "@/lib/phone";
import type { HotelContactsEdit } from "@/lib/db/hotelContacts";
import type { HotelContacts, PostalAddress } from "@/types";

/**
 * Проверка и приведение контактов отеля (таблица hotel_contacts). Без базы: правило одно для
 * переноса из конфига (lib/db/hotelContactsHandoff.ts) и для редактора в админке
 * (PUT /api/admin/hotel-contacts).
 *
 * Строгость — ровно та, что защищает сайт: ссылка должна вести туда, куда обещает подпись, и не
 * быть `javascript:`; телефон должен быть телефоном. Всё, что реальный отель может законно
 * указать, проходит: иностранный номер, адрес без индекса, имя Telegram из четырёх символов.
 * Пустой необязательный канал — null, то есть «канала нет».
 */

/** Поле, к которому относится ошибка, — ключи HotelContacts и части адреса */
export type HotelContactField =
  | "phone"
  | "email"
  | "telegram"
  | "whatsapp"
  | "postalCode"
  | "city"
  | "street"
  | "district"
  | "coordinates"
  | "yandexPlaceUrl";

type Parsed<T> = { ok: true; value: T } | { ok: false; error: string };

const ok = <T>(value: T): Parsed<T> => ({ ok: true, value });
const fail = (error: string): Parsed<never> => ({ ok: false, error });

/** Основной телефон: тот же разбор, что у телефона гостя (lib/phone.ts), и тот же вид показа */
export function parseHotelPhone(input: string): Parsed<string> {
  const value = input.trim();
  if (!value) return fail("Укажите телефон отеля");
  const phone = parseGuestPhone(value);
  return phone ? ok(phone.display) : fail("Проверьте номер телефона");
}

export function parseHotelEmail(input: string): Parsed<string> {
  const value = input.trim();
  if (!value) return fail("Укажите почту отеля");
  if (value.length > HOTEL_CONTACT_LIMITS.email) return fail(`Адрес длиннее ${HOTEL_CONTACT_LIMITS.email} символов`);
  return z.email().safeParse(value).success ? ok(value) : fail("Проверьте адрес почты");
}

/** Адрес вида «host/путь» без схемы — дописать https://. Схему, кроме http(s), не принимаем */
function parseWebUrl(input: string): URL | null {
  const value = /^[a-z][a-z\d+.-]*:/i.test(input) ? input : `https://${input}`;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  return url.protocol === "https:" || url.protocol === "http:" ? url : null;
}

const TELEGRAM_HOSTS = new Set(["t.me", "www.t.me", "telegram.me", "www.telegram.me"]);
/** Имя пользователя Telegram: латиница, цифры, подчёркивание; 5–32 символа, коллекционные — от 4 */
const TELEGRAM_USERNAME = /^[A-Za-z][A-Za-z\d_]{3,31}$/;

/**
 * Telegram: «@имя», «имя» или ссылка t.me/имя → имя без «@». Ссылка-приглашение (t.me/+…,
 * joinchat) и ссылка с путём глубже имени — не имя, их не принимаем, а не обрезаем.
 */
export function parseTelegram(input: string): Parsed<string | null> {
  const value = input.trim();
  if (!value) return ok(null);
  let username = value;
  if (value.startsWith("@")) {
    username = value.slice(1);
  } else if (/[/.:]/.test(value)) {
    const url = parseWebUrl(value);
    if (!url || !TELEGRAM_HOSTS.has(url.hostname.toLowerCase())) return fail("Укажите имя в Telegram (@hotel) или ссылку t.me/hotel");
    const segments = url.pathname.split("/").filter(Boolean);
    if (segments[0]?.startsWith("+") || segments[0] === "joinchat") {
      return fail("Это ссылка-приглашение в группу. Укажите имя аккаунта отеля, например @hotel");
    }
    if (segments.length !== 1 || url.search || url.hash) return fail("Нужна ссылка на имя в Telegram вида t.me/hotel");
    username = segments[0];
  }
  return TELEGRAM_USERNAME.test(username) ? ok(username) : fail("Имя в Telegram — латиница, цифры и «_», начинается с буквы, от 5 символов");
}

const WHATSAPP_HOSTS = new Set(["wa.me", "www.wa.me", "api.whatsapp.com", "whatsapp.com", "www.whatsapp.com"]);

/**
 * WhatsApp: номер в любом написании или ссылка wa.me/<номер>, api.whatsapp.com/send?phone=<номер>
 * → номер в E.164 («+79000000000»). Номер разбирается тем же правилом, что телефон гостя.
 */
export function parseWhatsapp(input: string): Parsed<string | null> {
  const value = input.trim();
  if (!value) return ok(null);
  let raw = value;
  if (/[a-z]/i.test(value)) {
    const url = parseWebUrl(value);
    if (!url || !WHATSAPP_HOSTS.has(url.hostname.toLowerCase())) return fail("Укажите номер WhatsApp или ссылку wa.me/номер");
    const digits = (url.hostname.toLowerCase().endsWith("wa.me") ? url.pathname : url.searchParams.get("phone") ?? "").replace(/\D/g, "");
    if (!digits) return fail("В ссылке WhatsApp нет номера");
    raw = `+${digits}`;
  }
  const phone = parseGuestPhone(raw);
  return phone ? ok(`+${phone.key}`) : fail("Проверьте номер WhatsApp");
}

/** Домены Яндекса, на которых открываются Яндекс Карты: yandex.ru, yandex.com, yandex.kz, ya.ru… */
const YANDEX_HOST = /(^|\.)(yandex\.[a-z]{2,3}(\.[a-z]{2})?|ya\.ru)$/i;

/** Ссылка на карточку объекта в Яндекс Картах (необязательная) */
export function parseYandexPlaceUrl(input: string): Parsed<string | null> {
  const value = input.trim();
  if (!value) return ok(null);
  if (value.length > HOTEL_CONTACT_LIMITS.url) return fail(`Ссылка длиннее ${HOTEL_CONTACT_LIMITS.url} символов`);
  const url = parseWebUrl(value);
  if (!url || !YANDEX_HOST.test(url.hostname)) return fail("Нужна ссылка на Яндекс Карты: yandex.ru/maps/…");
  return ok(url.href);
}

/** Точка отеля: обе координаты или ни одной; широта −90…90, долгота −180…180 */
export function parseCoordinates(
  input: { lat: number; lng: number } | null
): Parsed<{ lat: number; lng: number } | null> {
  if (input === null) return ok(null);
  const { lat, lng } = input;
  if (typeof lat !== "number" || typeof lng !== "number" || !Number.isFinite(lat) || !Number.isFinite(lng)) {
    return fail("Точка на карте задана не числами");
  }
  if (lat < -90 || lat > 90) return fail("Широта — от −90 до 90");
  if (lng < -180 || lng > 180) return fail("Долгота — от −180 до 180");
  return ok({ lat, lng });
}

/** Часть адреса: пустая — "" (так её понимают потребители PostalAddress), длина — по пределу */
function parseAddressPart(field: keyof PostalAddress, input: string, required: boolean): Parsed<string> {
  const value = input.trim();
  if (!value && required) return fail("Укажите улицу и дом");
  const limit = HOTEL_CONTACT_LIMITS[field];
  return value.length > limit ? fail(`Не длиннее ${limit} символов`) : ok(value);
}

export interface HotelContactsInput {
  phone: string;
  email: string;
  telegram: string;
  whatsapp: string;
  address: PostalAddress;
  coordinates: { lat: number; lng: number } | null;
  yandexPlaceUrl: string;
}

export type HotelContactsCheck =
  | { ok: true; value: HotelContacts }
  | { ok: false; errors: Partial<Record<HotelContactField, string>> };

/** Проверить и привести все поля разом: ошибки — по полям, значение — только если ошибок нет */
export function checkHotelContacts(input: HotelContactsInput): HotelContactsCheck {
  const results = {
    phone: parseHotelPhone(input.phone),
    email: parseHotelEmail(input.email),
    telegram: parseTelegram(input.telegram),
    whatsapp: parseWhatsapp(input.whatsapp),
    postalCode: parseAddressPart("postalCode", input.address.postalCode, false),
    city: parseAddressPart("city", input.address.city, false),
    street: parseAddressPart("street", input.address.street, true),
    district: parseAddressPart("district", input.address.district, false),
    coordinates: parseCoordinates(input.coordinates),
    yandexPlaceUrl: parseYandexPlaceUrl(input.yandexPlaceUrl),
  } satisfies Record<HotelContactField, Parsed<unknown>>;

  const errors: Partial<Record<HotelContactField, string>> = {};
  for (const [field, result] of Object.entries(results) as [HotelContactField, Parsed<unknown>][]) {
    if (!result.ok) errors[field] = result.error;
  }
  if (Object.keys(errors).length > 0) return { ok: false, errors };

  const value = <T>(result: Parsed<T>): T => (result as { ok: true; value: T }).value;
  return {
    ok: true,
    value: {
      phone: value(results.phone),
      email: value(results.email),
      telegram: value(results.telegram),
      whatsapp: value(results.whatsapp),
      address: {
        postalCode: value(results.postalCode),
        city: value(results.city),
        street: value(results.street),
        district: value(results.district),
      },
      coordinates: value(results.coordinates),
      yandexPlaceUrl: value(results.yandexPlaceUrl),
    },
  };
}

/**
 * Поля основной формы контактов — то, что редактор присылает и что запись принимает (HotelContactsEdit). Точки, района и
 * страницы ВКонтакте здесь нет: точку ставит отдельное действие, район из админки убран (значение сохраняется), соцсети —
 * отдельный список (lib/socialLinkFields.ts).
 */
export interface HotelContactsEditInput {
  phone: string;
  email: string;
  telegram: string;
  whatsapp: string;
  address: { postalCode: string; city: string; street: string };
  yandexPlaceUrl: string;
}

export type HotelContactsEditCheck =
  | { ok: true; value: HotelContactsEdit }
  | { ok: false; errors: Partial<Record<HotelContactField, string>> };

/** Проверить поля формы разом: ошибки — по полям, значение — только если ошибок нет */
export function checkHotelContactsEdit(input: HotelContactsEditInput): HotelContactsEditCheck {
  const results = {
    phone: parseHotelPhone(input.phone),
    email: parseHotelEmail(input.email),
    telegram: parseTelegram(input.telegram),
    whatsapp: parseWhatsapp(input.whatsapp),
    postalCode: parseAddressPart("postalCode", input.address.postalCode, false),
    city: parseAddressPart("city", input.address.city, false),
    street: parseAddressPart("street", input.address.street, true),
    yandexPlaceUrl: parseYandexPlaceUrl(input.yandexPlaceUrl),
  } satisfies Partial<Record<HotelContactField, Parsed<unknown>>>;

  const errors: Partial<Record<HotelContactField, string>> = {};
  for (const [field, result] of Object.entries(results) as [HotelContactField, Parsed<unknown>][]) {
    if (!result.ok) errors[field] = result.error;
  }
  if (Object.keys(errors).length > 0) return { ok: false, errors };

  const value = <T>(result: Parsed<T>): T => (result as { ok: true; value: T }).value;
  return {
    ok: true,
    value: {
      phone: value(results.phone),
      email: value(results.email),
      telegram: value(results.telegram),
      whatsapp: value(results.whatsapp),
      address: { postalCode: value(results.postalCode), city: value(results.city), street: value(results.street) },
      yandexPlaceUrl: value(results.yandexPlaceUrl),
    },
  };
}

/**
 * Тело запроса редактора контактов в админке (PUT /api/admin/hotel-contacts): ровно эти поля — лишний ключ (в том числе
 * координаты, район и vkUrl) отклоняется целиком. Здесь только форма запроса; смысл полей проверяет checkHotelContactsEdit.
 */
const editText = z.string().max(HOTEL_CONTACT_LIMITS.url);
export const hotelContactsEditSchema = z.strictObject({
  /** Версия строки, с которой открыта форма (updated_at) */
  updatedAt: z.string().min(1).max(40),
  phone: editText,
  email: editText,
  telegram: editText,
  whatsapp: editText,
  address: z.strictObject({ postalCode: editText, city: editText, street: editText }),
  yandexPlaceUrl: editText,
});

/**
 * Тело запроса «Сохранить точку» (POST /api/admin/hotel-contacts/point): версия строки и точка (null — убрать). Координаты
 * проверяет parseCoordinates (обе числа, широта −90…90, долгота −180…180); лишний ключ — отказ.
 */
export const hotelPointSchema = z.strictObject({
  updatedAt: z.string().min(1).max(40),
  coordinates: z.strictObject({ lat: z.number(), lng: z.number() }).nullable(),
});
