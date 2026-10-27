import { resolveCta, type LeisureLinkContext } from "@/lib/leisureLinks";
import {
  LEISURE_CARD_FACTS_MAX,
  LEISURE_CATALOG_VISIBLE,
  LEISURE_CATEGORIES,
  LEISURE_CATEGORY_LABELS,
  LEISURE_FACT_LABELS,
  LEISURE_POPUP_FACTS_MAX,
  formatLeisureFact,
  inPopup,
  leisureMissing,
  onCard,
  type LeisureDraft,
} from "@/lib/leisureFields";
import type {
  LeisureCardLink,
  LeisureCategoryKey,
  LeisurePlaceRecord,
  LeisurePlaceView,
} from "@/types/leisure";

/**
 * Места досуга для сайта: записи каталога превращаются в готовые представления. Чистые функции без базы — их зовут
 * серверные читатели (lib/leisure.ts), клиентские компоненты (фильтр, раскрытие) и проверки на фикстурах.
 */

export interface LeisureViewContext extends LeisureLinkContext {
  /** Адрес связанной страницы или null, если её нет или она недоступна гостю (тогда карточка открывает окно) */
  resolveLink: (link: LeisureCardLink) => string | null;
}

const draftOf = (record: LeisurePlaceRecord): LeisureDraft => ({
  kind: record.kind,
  title: record.title,
  summary: record.summary,
  description: record.description,
  note: record.note,
  primaryCategory: record.primaryCategory,
  extraCategories: record.extraCategories,
  coordinates: record.coordinates,
  cardLink: record.cardLink,
  cta: record.cta,
  facts: record.facts,
  photoCount: record.photos.length,
  published: record.published,
});

/** Может ли гость видеть объект: опубликован и полон (даже если флаг выставлен в обход редактора, неполный объект не показывается) */
export function isVisibleToGuests(record: LeisurePlaceRecord): boolean {
  return record.published && leisureMissing(draftOf(record)).length === 0;
}

export function buildPlaceView(record: LeisurePlaceRecord, context: LeisureViewContext): LeisurePlaceView {
  const cardFacts = record.facts.filter(onCard).slice(0, LEISURE_CARD_FACTS_MAX).map((fact) => ({ type: fact.type, value: formatLeisureFact(fact) }));
  const facts = record.facts
    .filter(inPopup)
    .slice(0, LEISURE_POPUP_FACTS_MAX)
    .map((fact) => ({ type: fact.type, label: LEISURE_FACT_LABELS[fact.type], value: formatLeisureFact(fact) }));
  const coordinates = record.kind === "external" ? record.coordinates : null;
  return {
    id: record.id,
    kind: record.kind,
    title: record.title,
    categoryKey: record.primaryCategory,
    categoryLabel: LEISURE_CATEGORY_LABELS[record.primaryCategory],
    categoryKeys: [record.primaryCategory, ...record.extraCategories],
    summary: record.summary,
    description: record.description,
    note: record.note,
    photos: record.photos.map((photo) => ({
      src: photo.path,
      alt: photo.alt?.trim() || record.title,
      ...(photo.focal ? { focal: photo.focal } : {}),
      ...(photo.credit ? { credit: photo.credit } : {}),
    })),
    cardFacts,
    facts,
    coordinates,
    cardHref: record.cardLink ? context.resolveLink(record.cardLink) : null,
    cta: resolveCta({ kind: record.kind, cta: record.cta, coordinates, facts: record.facts }, context),
  };
}

/** Представления опубликованных объектов в порядке каталога */
export function buildLeisureViews(records: LeisurePlaceRecord[], context: LeisureViewContext): LeisurePlaceView[] {
  return records.filter(isVisibleToGuests).map((record) => buildPlaceView(record, context));
}

// ── Фильтр, раскрытие, карта ───────────────────────────────────────────────────────────────────

/** Категории, в которых есть хотя бы один объект, в фиксированном порядке. Пустые скрыты */
export function visibleLeisureCategories(views: LeisurePlaceView[]): { key: LeisureCategoryKey; label: string }[] {
  return LEISURE_CATEGORIES.filter((category) => views.some((view) => view.categoryKeys.includes(category.key)));
}

/** Фильтр нужен, только если видимых категорий больше одной: с одной он бессмыслен */
export function showLeisureFilter(visible: { key: string }[]): boolean {
  return visible.length > 1;
}

/** Объекты фильтра в порядке каталога; ключа нет («Все») — каждый один раз */
export function placesInCategory(views: LeisurePlaceView[], key: LeisureCategoryKey | null): LeisurePlaceView[] {
  return key === null ? views : views.filter((view) => view.categoryKeys.includes(key));
}

/**
 * Раскрытие каталога: до шести объектов — все и без кнопки; больше — первые шесть и кнопка, а раскрытый список показывает всё.
 * Состав карты от раскрытия не зависит — карта берёт места фильтра целиком (mappablePlaces).
 */
export function splitCatalog<T>(items: T[], expanded: boolean): { shown: T[]; hiddenCount: number; canToggle: boolean } {
  if (items.length <= LEISURE_CATALOG_VISIBLE) return { shown: items, hiddenCount: 0, canToggle: false };
  return expanded ? { shown: items, hiddenCount: 0, canToggle: true } : { shown: items.slice(0, LEISURE_CATALOG_VISIBLE), hiddenCount: items.length - LEISURE_CATALOG_VISIBLE, canToggle: true };
}

/** Координаты, которые Leaflet способен поставить на карту: конечные числа в пределах широты и долготы */
export function isMapPoint(point: { lat: number; lng: number } | null): point is { lat: number; lng: number } {
  return point !== null && Number.isFinite(point.lat) && Number.isFinite(point.lng) && Math.abs(point.lat) <= 90 && Math.abs(point.lng) <= 180;
}

/**
 * Места фильтра, которые можно поставить на карту: внешние и с пригодными координатами. Активности отеля — никогда. Далёкое
 * место не скрывается: непригодна только точка, которую карта физически не примет (NaN, за пределами широты и долготы)
 */
export function mappablePlaces(views: LeisurePlaceView[]): LeisurePlaceView[] {
  return views.filter((view) => view.kind === "external" && isMapPoint(view.coordinates));
}

/** Нужна ли секция карты: есть ключ тайлов и хотя бы одно место с координатами. Иначе секции нет, каталог работает без неё */
export function leisureMapEnabled(apiKey: string, views: LeisurePlaceView[]): boolean {
  return apiKey.trim() !== "" && mappablePlaces(views).length > 0;
}
