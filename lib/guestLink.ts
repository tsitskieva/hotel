import { siteConfig } from "@/config/site.config";
import { hotelToday, shiftDays } from "@/lib/dates";

/**
 * Ссылка гостя на его заявку — раздел 9 файла состояния проекта.
 *
 * Адрес содержит случайный токен, а не номер заявки: по номеру чужая заявка открывалась бы
 * перебором, а на странице видны имя, телефон и даты поездки. Номер заявки на странице тоже
 * есть, но только как то, что гость называет по телефону.
 *
 * Модуль без зависимостей от БД и без `node:crypto`: его импортируют и страница, и админка,
 * и напоминание в браузере. `crypto.getRandomValues` есть и в Node, и в браузере.
 */

/**
 * 32 символа по 6 бит — 192 бита случайности. Перебор исключён: даже при миллионе заявок
 * и миллиарде попыток в секунду вероятность угадать остаётся астрономически малой.
 */
const TOKEN_LENGTH = 32;

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

/** Токен без символов, требующих экранирования в адресе: его копируют и вставляют руками */
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{32}$/;

export function createGuestToken(): string {
  const bytes = new Uint8Array(TOKEN_LENGTH);
  crypto.getRandomValues(bytes);
  // 256 делится на 64 нацело, поэтому остаток от деления не перекашивает алфавит
  let token = "";
  for (const byte of bytes) token += ALPHABET[byte % ALPHABET.length];
  return token;
}

/**
 * Годится ли строка из адреса на роль токена. Проверяется до обращения к базе: мусор
 * и попытки подставить SQL или путь не должны доходить до запроса.
 */
export function isGuestToken(value: string): boolean {
  return TOKEN_PATTERN.test(value);
}

export function guestRequestPath(token: string): string {
  return `/request/${token}`;
}

/**
 * Полный адрес страницы заявки — для письма: в письме относительной ссылки не бывает.
 * Откуда берётся `origin` и почему не из заголовков запроса — lib/siteUrl.ts.
 */
export function guestRequestUrl(token: string, origin: string): string {
  return new URL(guestRequestPath(token), origin).toString();
}

/**
 * Адрес, по которому браузер спрашивает, жива ли ещё запомненная заявка. Стоит рядом со
 * страницей намеренно: два адреса с одним токеном должны меняться вместе.
 */
export function guestRequestApiPath(token: string): string {
  return `/api/request/${token}`;
}

/**
 * Жива ли ещё ссылка. Срок — до даты выезда плюс запас из данных отеля: страница нужна
 * гостю и после поездки (проверить, что и на сколько было), но не бессрочно — по ней
 * доступны персональные данные, и вечно открытой она быть не должна.
 *
 * Сравниваются календарные даты по времени отеля, как везде в проекте: дата выезда — не
 * момент времени, и от пояса сервера зависеть не может.
 */
export function guestLinkValid(
  booking: { checkOut: string },
  today: string = hotelToday()
): boolean {
  return today <= shiftDays(booking.checkOut, siteConfig.booking.guestPage.linkExtraDays);
}
