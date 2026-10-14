import { siteConfig } from "@/config/site.config";
import { hasReviews } from "@/lib/reviews";
import type { SiteSectionConfig, SiteSectionKey } from "@/types";

/**
 * Какие разделы сайта видит гость — единственное место, где это решается. Шапка, мобильное меню,
 * подвал и любая другая навигация получают готовый список getAvailableSections() и своих условий
 * («есть ли ресторан», «есть ли отзывы») не пишут.
 *
 * Раздел доступен, если:
 * 1. он предусмотрен на этом сайте — `enabled` в siteConfig.sections (решение студии);
 * 2. и его условие по данным, если оно у раздела есть, выполнено (SECTION_DATA_CONDITIONS).
 *
 * Есть ли страница раздела в коде — не проверяется: включённый раздел без страницы остаётся в
 * навигации, пока страницу не сделают.
 *
 * Вызывать на сервере (layout, страница) и передавать список клиентским компонентам пропом:
 * условия по данным будут читать базу.
 */

export interface AvailableSection {
  key: SiteSectionKey;
  path: string;
  label: string;
}

/** Условие по данным: раздел предусмотрен, но показывается, только если ему есть что показать */
export type SectionDataCondition = () => boolean;

/**
 * Условия по данным у разделов. Раздела нет в списке — у него условий нет, решает только `enabled`.
 *
 * Точка подключения «Чем заняться»: когда появится модель мест досуга, сюда добавляется
 * `thingsToDo: () => countPublishedLeisure() > 0` — и раздел пропадёт из навигации, пока
 * опубликованных мест нет. Потребители списка при этом не меняются.
 */
export const SECTION_DATA_CONDITIONS: Partial<Record<SiteSectionKey, SectionDataCondition>> = {
  // Отзывы считаются там же, где их считает главная (lib/reviews.ts): ноль отзывов — нет раздела
  reviews: hasReviews,
};

/** Доступные разделы из данной конфигурации и условий — в порядке конфигурации */
export function resolveSections(
  sections: SiteSectionConfig[],
  conditions: Partial<Record<SiteSectionKey, SectionDataCondition>> = SECTION_DATA_CONDITIONS
): AvailableSection[] {
  return sections
    .filter((section) => section.enabled && (conditions[section.key]?.() ?? true))
    .map(({ key, path, label }) => ({ key, path, label }));
}

/** Разделы, которые видит гость на этом сайте */
export function getAvailableSections(): AvailableSection[] {
  return resolveSections(siteConfig.sections);
}

/** Доступен ли раздел — для страницы раздела (notFound) и ссылок на него вне навигации */
export function isSectionAvailable(key: SiteSectionKey): boolean {
  return getAvailableSections().some((section) => section.key === key);
}
