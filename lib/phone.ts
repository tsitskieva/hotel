import { parsePhoneNumberFromString } from "libphonenumber-js/core";
import metadata from "libphonenumber-js/min/metadata";
import { siteConfig } from "@/config/site.config";

/**
 * Правило телефона гостя — одно на весь проект, как calculateTotal для цены. Им проверяет
 * форма на сайте, форма в админке и zod на сервере: браузер проверяет, чтобы гость увидел
 * ошибку сразу, сервер — потому что клиенту не верим.
 *
 * Гость пишет номер как привык: «+7 900 000-00-01», «8 (900) 000 00 01», «9000000001».
 * Все три — один телефон, и в базу он должен попасть в одном виде, иначе постоянный гость
 * выглядит новым.
 *
 * Номер принимается по «возможен ли» (isPossible), а не по строгой принадлежности к
 * выделенным диапазонам (isValid). Строгая проверка отклоняет настоящие номера из новых
 * диапазонов, которых ещё нет в метаданных библиотеки, — и гость не может оставить заявку.
 * Плата за это известна: номер с возможной длиной, но заведомо несуществующий, пройдёт.
 *
 * Метаданные — `min`, самый лёгкий набор: длины и форматы, без таблиц диапазонов, которые
 * нам всё равно не нужны. В браузер они едут отдельным куском и только на шаге контактов
 * (lib/phoneClient.ts).
 *
 * Берём `core` и передаём метаданные явно, а не готовый `libphonenumber-js/min`: тот
 * подтягивает JSON через require внутри себя, и под tsx (сид и проверочные скрипты)
 * метаданные до него не доезжают — падает на первом же номере. Явная передача работает
 * одинаково и в сборке Next, и в скриптах, и заодно видно, какой набор используется.
 */
export interface GuestPhone {
  /** Единый вид для показа и хранения: «+7 900 000 00 01», «+49 30 1234567» */
  display: string;
  /** Ключ гостя: E.164 без «+», только цифры — «79000000001» */
  key: string;
}

/** Номер гостя или null, если номером это быть не может */
export function parseGuestPhone(input: string): GuestPhone | null {
  const parsed = parsePhoneNumberFromString(
    input.trim(),
    siteConfig.business.guestPhone.country,
    metadata
  );
  if (!parsed || !parsed.isPossible()) return null;
  return { display: parsed.formatInternational(), key: parsed.number.replace("+", "") };
}

/**
 * Ключ, по которому разные брони узнаются как один гость. Для разобранного номера — цифры
 * E.164. Для неразобранного (записи старее этого правила, которые миграция намеренно не
 * переписывала) — прежнее поведение lib/guests.ts: цифры с российскими подстановками.
 * Формат ключа не меняется, поэтому старые записи гостей продолжают совпадать с новыми.
 */
export function phoneKey(contact: string): string {
  return parseGuestPhone(contact)?.key ?? phoneSearchKey(contact);
}

/**
 * Ключ для поиска по ЧАСТИ номера в админке: кусок номера разобрать нечем, поэтому только
 * цифры и две российские подстановки. Отдельная функция намеренно: это не приведение к
 * единому виду, а подготовка строки для LIKE.
 */
export function phoneSearchKey(query: string): string {
  let digits = query.replace(/\D/g, "");
  if (digits.length === 11 && digits.startsWith("8")) digits = `7${digits.slice(1)}`;
  else if (digits.length === 10 && digits.startsWith("9")) digits = `7${digits}`;
  return digits;
}
