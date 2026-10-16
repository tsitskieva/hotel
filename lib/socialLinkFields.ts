import { z } from "zod";
import { SOCIAL_LINKS_MAX, SOCIAL_URL_MAX, isSocialPlatform, socialPlatformLabel, type SocialLinkItem, type SocialPlatform } from "@/lib/socialPlatforms";

/**
 * Проверка и приведение ссылок на страницы отеля в соцсетях. Без базы: правило одно для переноса прежнего VK
 * (lib/db/hotelSocialLinksHandoff.ts), ручки админки и проверок.
 *
 * Ссылка должна вести туда, куда обещает название платформы: домен — официальный домен выбранной платформы (в том
 * числе мобильный и прежний, который ещё работает), путь — форма публичной страницы. Всё остальное отклоняется:
 * - не http(s): `javascript:`, `data:`, `tg://` и любые другие схемы не принимаются (адрес без схемы получает https);
 * - адрес с логином или паролем (`https://user:pass@vk.com/…`) и с портом;
 * - чужой домен и «похожий» домен (`vk.com.evil.example`, `notvk.com`): сравнивается точное имя узла, а не окончание строки;
 * - корень сайта без страницы, служебные переходы (`vk.com/away.php`, `ok.ru/dk`).
 * Результат — нормализованный https-адрес без якоря; запрос (`?…`) сохраняется только там, где он часть адреса страницы.
 */

type Parsed<T> = { ok: true; value: T } | { ok: false; error: string };
const ok = <T>(value: T): Parsed<T> => ({ ok: true, value });
const fail = (error: string): Parsed<never> => ({ ok: false, error });

interface PlatformRule {
  /** Точные имена узла (в нижнем регистре) */
  hosts: readonly string[];
  /** Проверка пути (с ведущим «/», без хвостового) и запроса; true — форма допустима */
  path: (pathname: string, url: URL) => boolean;
  /** Запрос — часть адреса страницы (плейлист YouTube) */
  keepSearch?: (url: URL) => boolean;
  /** Подсказка, какая ссылка нужна */
  hint: string;
}

const RULES: Record<SocialPlatform, PlatformRule> = {
  vk: {
    hosts: ["vk.com", "www.vk.com", "m.vk.com", "vk.ru", "www.vk.ru", "m.vk.ru"],
    // vk.com/<имя>, /club<id>, /public<id>, /id<id>, /event<id>; служебный переход /away не страница отеля
    path: (p) => /^\/[A-Za-z0-9._-]{2,64}$/.test(p) && !/^\/(away|away\.php|login|share|share\.php)$/i.test(p),
    hint: "Нужна ссылка на страницу ВКонтакте: vk.com/название или vk.com/club123",
  },
  telegram: {
    hosts: ["t.me", "www.t.me", "telegram.me", "www.telegram.me", "telegram.dog", "www.telegram.dog"],
    // t.me/<имя>, t.me/+<приглашение>, t.me/joinchat/<приглашение>, t.me/s/<имя> (просмотр канала); core.telegram.org/api/links
    path: (p) =>
      /^\/[A-Za-z][A-Za-z0-9_]{3,31}$/.test(p) ||
      /^\/\+[A-Za-z0-9_-]{6,}$/.test(p) ||
      /^\/joinchat\/[A-Za-z0-9_-]{6,}$/.test(p) ||
      /^\/s\/[A-Za-z][A-Za-z0-9_]{3,31}$/.test(p),
    hint: "Нужна ссылка на канал Telegram: t.me/название или ссылка-приглашение t.me/+…",
  },
  max: {
    hosts: ["max.ru", "www.max.ru", "web.max.ru"],
    // max.ru/<ник> (в том числе web.max.ru) и ссылки-приглашения max.ru/join/<ключ>: так выглядят публичные каналы MAX
    // (dev.max.ru/docs/channels). Формат профиля `max.ru/u/…` официально не подтверждён и не принимается
    path: (p) => /^\/join\/[A-Za-z0-9_-]{6,}$/.test(p) || (/^\/[A-Za-z0-9._-]{2,64}$/.test(p) && !/^\/(join|login|auth)$/i.test(p)),
    hint: "Нужна ссылка на канал или профиль MAX: max.ru/название или max.ru/join/…",
  },
  ok: {
    hosts: ["ok.ru", "www.ok.ru", "m.ok.ru"],
    // ok.ru/group/<id>, /profile/<id>, /<короткое имя> (apiok.ru, url.getInfo); служебный /dk и переходы не страница отеля
    path: (p) =>
      /^\/(group|profile)\/[A-Za-z0-9._-]{2,64}$/.test(p) ||
      (/^\/[A-Za-z0-9._-]{2,64}$/.test(p) && !/^\/(dk|st\.cmd|away)$/i.test(p)),
    hint: "Нужна ссылка на группу или профиль Одноклассников: ok.ru/group/…",
  },
  youtube: {
    hosts: ["youtube.com", "www.youtube.com", "m.youtube.com"],
    // /@имя, /channel/<id>, /c/<имя>, /user/<имя>, /playlist?list=…; ссылки на отдельные видео — не страница отеля
    path: (p, url) =>
      /^\/@[A-Za-z0-9._-]{3,64}$/.test(p) ||
      /^\/(channel|c|user)\/[A-Za-z0-9._-]{2,64}$/.test(p) ||
      (p === "/playlist" && /^[A-Za-z0-9_-]{10,}$/.test(url.searchParams.get("list") ?? "")),
    keepSearch: (url) => url.pathname.replace(/\/+$/, "") === "/playlist",
    hint: "Нужна ссылка на канал YouTube: youtube.com/@название или youtube.com/channel/…",
  },
  rutube: {
    hosts: ["rutube.ru", "www.rutube.ru"],
    // rutube.ru/channel/<числовой id> — формат канала по справке Rutube; другие формы официально не подтверждены
    path: (p) => /^\/channel\/\d{1,20}$/.test(p),
    hint: "Нужна ссылка на канал Rutube: rutube.ru/channel/12345 (номер канала)",
  },
};

/** Адрес без схемы («vk.com/hotel») получает https; любая другая схема, кроме http(s), — не адрес страницы */
function parseWebUrl(input: string): URL | null {
  const value = /^[a-z][a-z\d+.-]*:/i.test(input) ? input : `https://${input}`;
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:" ? url : null;
  } catch {
    return null;
  }
}

/** Ссылка на страницу платформы → нормализованный https-адрес; ошибка — человеческим языком */
export function parseSocialUrl(platform: SocialPlatform, input: string): Parsed<string> {
  const rule = RULES[platform];
  const label = socialPlatformLabel(platform);
  const raw = input.trim();
  if (!raw) return fail(`Укажите ссылку на страницу в ${label} или удалите эту сеть`);
  if (raw.length > SOCIAL_URL_MAX) return fail(`Ссылка длиннее ${SOCIAL_URL_MAX} символов`);

  // «@имя» — привычная запись канала Telegram
  const text = platform === "telegram" && raw.startsWith("@") ? `t.me/${raw.slice(1)}` : raw;
  const url = parseWebUrl(text);
  if (!url) return fail(rule.hint);
  if (url.username || url.password) return fail("В ссылке не должно быть логина и пароля");
  if (url.port) return fail("В ссылке не должно быть номера порта");

  const host = url.hostname.toLowerCase();
  if (!rule.hosts.includes(host)) return fail(rule.hint);
  const pathname = url.pathname.replace(/\/+$/, "");
  if (pathname === "" || !rule.path(pathname, url)) return fail(rule.hint);

  const search = rule.keepSearch?.(url) ? `?list=${encodeURIComponent(url.searchParams.get("list") ?? "")}` : "";
  return ok(`https://${host}${pathname}${search}`);
}

export type SocialLinksCheck =
  | { ok: true; items: SocialLinkItem[] }
  | { ok: false; errors: Partial<Record<SocialPlatform, string>>; list?: string };

/**
 * Проверить весь присланный список: платформа системная, без повторов, не больше шести, каждая ссылка — по правилу своей
 * платформы. Ошибки — по платформам (экран показывает их у строки); общая — `list`.
 */
export function checkSocialLinks(input: readonly { platform: string; url: string }[]): SocialLinksCheck {
  if (input.length > SOCIAL_LINKS_MAX) return { ok: false, errors: {}, list: `Не больше ${SOCIAL_LINKS_MAX} сетей` };
  const errors: Partial<Record<SocialPlatform, string>> = {};
  const items: SocialLinkItem[] = [];
  const seen = new Set<string>();
  let list: string | undefined;
  for (const entry of input) {
    if (!isSocialPlatform(entry.platform)) {
      list = "Такой платформы нет в списке";
      continue;
    }
    if (seen.has(entry.platform)) {
      errors[entry.platform] = "Эта сеть уже есть в списке: у каждой платформы одна ссылка";
      continue;
    }
    seen.add(entry.platform);
    const parsed = parseSocialUrl(entry.platform, entry.url);
    if (parsed.ok) items.push({ platform: entry.platform, url: parsed.value });
    else errors[entry.platform] = parsed.error;
  }
  if (Object.keys(errors).length > 0 || list) return { ok: false, errors, ...(list ? { list } : {}) };
  return { ok: true, items };
}

/** Тело запроса сохранения списка: ровно эти поля, лишний ключ отклоняется целиком */
export const socialLinksSaveSchema = z.strictObject({
  /** Версия списка, с которой открыт экран */
  version: z.string().min(1).max(20),
  items: z
    .array(z.strictObject({ platform: z.string().min(1).max(20), url: z.string().max(SOCIAL_URL_MAX * 2) }))
    .max(SOCIAL_LINKS_MAX),
});
