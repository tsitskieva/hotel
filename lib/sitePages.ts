import { isSectionAvailable } from "@/lib/siteSections";
import type { SiteSectionKey } from "@/types";

/**
 * Есть ли у раздела сайта настоящая страница в коде. `siteConfig.sections` и навигация этого не знают:
 * включённый раздел без страницы остаётся в меню и ведёт на 404 (lib/siteSections.ts). Ссылки изнутри
 * контента (например, «Перейти в контакты» на /guests) так вести нельзя — им нужна страница, которая
 * действительно открывается.
 *
 * Флаги ведёт человек: сделал страницу раздела (`app/(site)/<адрес>/page.tsx`) — ставит `true` здесь.
 * Забыть это проверка не даст: `npm run check:guests` сверяет каждый флаг с наличием файла страницы.
 */
export const SECTION_HAS_PAGE: Record<SiteSectionKey, boolean> = {
  rooms: true,
  services: true,
  restaurant: false,
  thingsToDo: false,
  about: false,
  reviews: false,
  guests: true,
  contacts: false,
};

/** Страница раздела существует и раздел доступен гостю — на неё можно ссылаться из контента */
export function isSectionPageAvailable(key: SiteSectionKey): boolean {
  return SECTION_HAS_PAGE[key] && isSectionAvailable(key);
}
