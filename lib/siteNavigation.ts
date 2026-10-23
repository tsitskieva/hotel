import type { AvailableSection } from "@/lib/siteSections";
import type { SiteSectionKey } from "@/types";

/**
 * Как доступные разделы раскладываются в навигации. Какие разделы доступны, решает только
 * getAvailableSections() (lib/siteSections.ts) — здесь лишь раскладка уже доступных: группа
 * «Отель» в шапке и мобильном меню, две колонки в подвале. Недоступный раздел просто не попадает
 * никуда; пустая группа и пустая колонка не выводятся. Без базы — модуль читает и браузер.
 */

/** Разделы, которые шапка и мобильное меню собирают в группу «Отель ⌄» */
export const HOTEL_GROUP: readonly SiteSectionKey[] = ["about", "guests"];

/** Разделы, которых нет в шапке и мобильном меню; в подвале они остаются */
export const HEADER_HIDDEN: readonly SiteSectionKey[] = ["reviews"];

/**
 * Колонки навигации подвала: подвал группу «Отель» не повторяет, все разделы — прямые ссылки. «Отзывы» в подвал не входят
 * (секция отзывов живёт на главной; шапка их тоже не выводит), адрес `/reviews` остаётся прежним.
 */
export const FOOTER_COLUMNS: readonly (readonly SiteSectionKey[])[] = [
  ["rooms", "services", "restaurant", "thingsToDo"],
  ["about", "guests", "contacts"],
];

export type HeaderNavEntry =
  | { kind: "link"; section: AvailableSection }
  | { kind: "group"; label: string; sections: AvailableSection[] };

/**
 * Пункты шапки и мобильного меню в порядке разделов. Группа «Отель» встаёт на место своего первого
 * доступного раздела; ни одного доступного — группы нет вовсе.
 */
export function headerNavigation(sections: AvailableSection[], groupLabel: string): HeaderNavEntry[] {
  const visible = sections.filter((section) => !HEADER_HIDDEN.includes(section.key));
  const grouped = visible.filter((section) => HOTEL_GROUP.includes(section.key));
  const entries: HeaderNavEntry[] = [];
  for (const section of visible) {
    if (!HOTEL_GROUP.includes(section.key)) entries.push({ kind: "link", section });
    else if (section === grouped[0]) entries.push({ kind: "group", label: groupLabel, sections: grouped });
  }
  return entries;
}

/** Колонки подвала из доступных разделов; пустые колонки выпадают */
export function footerColumns(sections: AvailableSection[]): AvailableSection[][] {
  return FOOTER_COLUMNS.map((keys) => sections.filter((section) => keys.includes(section.key))).filter(
    (column) => column.length > 0
  );
}

/**
 * Колонки подвала с заголовками групп: заголовок стоит по номеру колонки в `FOOTER_COLUMNS` (пустая колонка выпадает
 * вместе со своим заголовком, второй не сдвигается на место первого).
 */
export function footerGroups(
  sections: AvailableSection[],
  headings: readonly string[]
): { heading: string; sections: AvailableSection[] }[] {
  return FOOTER_COLUMNS.map((keys, index) => ({
    heading: headings[index] ?? "",
    sections: sections.filter((section) => keys.includes(section.key)),
  })).filter((group) => group.sections.length > 0);
}

/** Открыт ли раздел: его адрес или вложенный (`/rooms/standard` — раздел «Номера») */
export function isSectionActive(pathname: string, path: string): boolean {
  return pathname === path || pathname.startsWith(`${path}/`);
}
