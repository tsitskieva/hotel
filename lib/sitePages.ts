import { siteConfig } from "@/config/site.config";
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
  about: true,
  reviews: false,
  guests: true,
  contacts: true,
};

/** Страница раздела существует и раздел доступен гостю — на неё можно ссылаться из контента */
export function isSectionPageAvailable(key: SiteSectionKey): boolean {
  return SECTION_HAS_PAGE[key] && isSectionAvailable(key);
}

/**
 * Адрес ссылки из контента (кнопка «Связаться с отелем» в услугах и т. п.). Системный адрес раздела «Контакты»
 * ведёт только на существующую, доступную страницу: раздел выключили — ссылки нет (null), а не 404. Любой другой
 * адрес — ссылка клиента (форма, мессенджер) — возвращается как есть.
 */
export function contentLinkHref(href: string): string | null {
  const contacts = siteConfig.sections.find((section) => section.key === "contacts");
  if (contacts && href === contacts.path) return isSectionPageAvailable("contacts") ? href : null;
  return href;
}
