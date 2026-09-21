/**
 * Адрес сайта для ссылок в письмах — раздел 9 файла состояния.
 *
 * Подставлять его из заголовков запроса на рабочей сборке нельзя. Заголовок `Host`
 * подделывается кем угодно: злоумышленник отправляет заявку с чужой почтой и поддельным
 * заголовком, а отель своими руками присылает этому человеку подлинное письмо со ссылкой
 * на чужой сайт. Поэтому на рабочей сборке адрес обязан быть задан в настройках, а не
 * выведен из запроса.
 *
 * Адрес не задан — писем гостю нет вовсе. Это хуже, чем письмо без ссылки, только на первый
 * взгляд: письмо про заявку без ссылки на заявку гостю бесполезно, а тихая подстановка чужого
 * адреса опасна. В карточке администратор видит то же, что при ненастроенной почте.
 */

function normalize(value: string): string | null {
  try {
    const url = new URL(value);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    // Без завершающей косой черты: адрес заявки приклеивается к нему через new URL()
    return url.origin;
  } catch {
    return null;
  }
}

/**
 * `null` — ссылку в письме собрать не из чего. В режиме разработки адрес берётся из
 * заголовков запроса, чтобы демо работало без настройки; на рабочей сборке — только
 * из `PUBLIC_SITE_URL`.
 */
export function resolveSiteUrl(request?: { headers: Headers }): string | null {
  const configured = process.env.PUBLIC_SITE_URL?.trim();

  if (configured) {
    const normalized = normalize(configured);
    if (!normalized) {
      console.error(
        `[notifications] PUBLIC_SITE_URL не похож на адрес сайта: «${configured}». ` +
          "Ожидается http://… или https://… — письма гостю отправляться не будут."
      );
    }
    return normalized;
  }

  if (process.env.NODE_ENV === "production") {
    console.error(
      "[notifications] PUBLIC_SITE_URL не задан — письма гостю отправляться не будут. " +
        "Задайте адрес сайта в .env: из заголовков запроса его брать нельзя, заголовок подделывается."
    );
    return null;
  }

  // Режим разработки: адреса в настройках нет, берём из запроса, чтобы демо работало сразу
  const host = request?.headers.get("host");
  if (!host) return null;
  const protocol = request?.headers.get("x-forwarded-proto") ?? "http";
  return normalize(`${protocol}://${host}`);
}
