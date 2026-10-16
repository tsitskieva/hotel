import { siteConfig } from "@/config/site.config";
import { db } from "@/lib/db";
import { readCatalogVersion, LEISURE_LINK_SECTIONS } from "@/lib/db/leisurePlaces";
import { readHomeLeisureRaw } from "@/lib/db/homeLeisure";
import { getExpandedServicePage } from "@/lib/expandedServices";
import { getHotelContacts } from "@/lib/hotelContacts";
import { LEISURE_CATEGORY_LABELS, leisureMissing, type LeisureDraft } from "@/lib/leisureFields";
import { getLeisureRecords, resolveLeisureCardLink } from "@/lib/leisure";
import { getYandexTilesApiKey } from "@/lib/mapTiles";
import { isSectionPageAvailable } from "@/lib/sitePages";
import type { LeisureOrigin, LeisurePlaceRecord } from "@/types/leisure";

/**
 * Состояние для админки «Чем заняться» → «Каталог»: список объектов со статусом и недостающим для публикации, версия каталога,
 * варианты связанной страницы и данные для карты в редакторе. Читает только сервер; пишет — lib/leisurePlaces.ts.
 */

export const toDraft = (record: LeisurePlaceRecord): LeisureDraft => ({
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

export interface LeisureAdminRow {
  id: string;
  title: string;
  kindLabel: string;
  categoryLabel: string;
  origin: LeisureOrigin;
  published: boolean;
  /** Опубликован, но гостю не виден: после правки в обход редактора не хватает обязательного */
  broken: boolean;
  revision: number;
  photo: { src: string; alt: string } | null;
  missing: string[];
  onHome: boolean;
  /** Связанная страница выбрана, но сейчас недоступна — карточка откроет окно */
  linkWarning: string | null;
}

export interface LeisureCatalogAdminState {
  catalogVersion: string;
  places: LeisureAdminRow[];
}

const KIND_LABELS = { external: "Внешнее место", hotel: "Активность в отеле" } as const;

export function getLeisureCatalogAdminState(): LeisureCatalogAdminState {
  const home = new Set(readHomeLeisureRaw().placeIds);
  return {
    catalogVersion: readCatalogVersion(db),
    places: getLeisureRecords().map((record) => {
      const missing = leisureMissing(toDraft(record));
      return {
        id: record.id,
        title: record.title || "Без названия",
        kindLabel: KIND_LABELS[record.kind],
        categoryLabel: LEISURE_CATEGORY_LABELS[record.primaryCategory],
        origin: record.origin,
        published: record.published,
        broken: record.published && missing.length > 0,
        revision: record.revision,
        photo: record.photos[0] ? { src: record.photos[0].path, alt: record.photos[0].alt ?? record.title } : null,
        missing,
        onHome: home.has(record.id),
        linkWarning: record.cardLink && resolveLeisureCardLink(record.cardLink) === null ? "Связанная страница недоступна — карточка откроет окно подробностей." : null,
      };
    }),
  };
}

export interface LeisureLinkOptions {
  sections: { key: string; label: string; available: boolean }[];
  services: { id: string; title: string }[];
}

function linkOptions(): LeisureLinkOptions {
  const sections = LEISURE_LINK_SECTIONS.map((key) => ({
    key,
    label: siteConfig.sections.find((section) => section.key === key)?.label ?? key,
    available: isSectionPageAvailable(key),
  }));
  const rows = db
    .prepare("SELECT id, slug, COALESCE(NULLIF(display_name, ''), name) AS title FROM services WHERE public_visible = 1 AND representation = 'expanded' AND slug IS NOT NULL ORDER BY name")
    .all() as { id: string; slug: string; title: string }[];
  return { sections, services: rows.filter((row) => getExpandedServicePage(row.slug) !== null).map(({ id, title }) => ({ id, title })) };
}

export interface LeisureEditorState {
  place: LeisurePlaceRecord;
  catalogVersion: string;
  onHome: boolean;
  options: LeisureLinkOptions;
  /** Ключ тайлов и точка отеля — для выбора точки на карте */
  apiKey: string;
  hotelPoint: { lat: number; lng: number } | null;
}

export function getLeisureEditorState(id: string): LeisureEditorState | null {
  const place = getLeisureRecords().find((record) => record.id === id);
  if (!place) return null;
  return {
    place,
    catalogVersion: readCatalogVersion(db),
    onHome: readHomeLeisureRaw().placeIds.includes(id),
    options: linkOptions(),
    apiKey: getYandexTilesApiKey(),
    hotelPoint: getHotelContacts().coordinates,
  };
}
