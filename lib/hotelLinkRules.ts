import { HOTEL_CONTACT_LIMITS } from "@/lib/hotelContactLimits";

/**
 * Правила ссылок контактов отеля, которым не нужны ни zod, ни библиотека номеров: Telegram и ссылка на карточку
 * Яндекс Карт. Вынесены из lib/hotelContactFields.ts, чтобы редактор админки проверял эти поля при уходе из поля
 * теми же функциями, что и сервер, не загружая в браузер метаданные телефонов. lib/hotelContactFields.ts
 * реэкспортирует их — для всех прочих потребителей ничего не изменилось.
 */

export type Parsed<T> = { ok: true; value: T } | { ok: false; error: string };

const ok = <T>(value: T): Parsed<T> => ({ ok: true, value });
const fail = (error: string): Parsed<never> => ({ ok: false, error });

/** Адрес вида «host/путь» без схемы — дописать https://. Схему, кроме http(s), не принимаем */
export function parseWebUrl(input: string): URL | null {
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
