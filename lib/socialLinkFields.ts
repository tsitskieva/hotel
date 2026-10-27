import { z } from "zod";
import { parseSocialUrl } from "@/lib/socialUrlRules";
import { SOCIAL_LINKS_MAX, SOCIAL_URL_MAX, isSocialPlatform, type SocialLinkItem, type SocialPlatform } from "@/lib/socialPlatforms";

export { parseSocialUrl };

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
