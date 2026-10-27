import { db } from "@/lib/db";
import { expandedProblems, resolveTitle, type ExpandedCta, type PageMediaSlot } from "@/lib/serviceExpanded";
import { factsOf, type KeyServiceFact } from "@/lib/showcase";
import { SERVICE_PUBLIC_LIMITS } from "@/lib/serviceFields";
import type { ImageAsset, ServiceUnit } from "@/types";

/**
 * Расширенные услуги на сайте (C8): промо на странице «Услуги» и страница /services/<slug>. Оба —
 * представления одной услуги и читаются одним путём (loadExpanded): что не годится для страницы, не
 * попадает и в промо. Годится — показана на сайте (public_visible = 1), расширенная и с полным
 * обязательным содержимым по lib/serviceExpanded.ts. Запись держит то же правило
 * (lib/db/services.ts); здесь оно повторяется на чтении, чтобы база в недопустимом состоянии (ручная
 * правка, или показанная услуга, ставшая неготовой после ужесточения правила, — например, пункт без
 * фото) не дала гостю пустую или сломанную страницу: такая услуга пропадает с сайта целиком (и
 * промо, и страница), данные остаются. Заглушка фото обязательное фото не заменяет.
 *
 * Наружу уходят только публичные поля: адрес, тексты, адреса файлов с подписями и кадрированием,
 * факты. Идентификаторы изображений, размеры, черновые поля и состояние записи — нет.
 */

export interface ExpandedFeature {
  title: string;
  description: string;
  fact?: string;
  /** Обязательно: пункт без фото услугу неготовой делает (lib/serviceExpanded.ts) */
  image: ImageAsset;
}

export interface ExpandedServicePage {
  slug: string;
  /** H1: свой заголовок страницы → заголовок на сайте → название */
  title: string;
  label?: string;
  intro: string;
  heroImage: ImageAsset;
  /** Факты первого экрана — факты услуги (0–4) */
  facts: KeyServiceFact[];
  about: { heading: string; text: string; image?: ImageAsset };
  features: { heading: string; items: ExpandedFeature[] };
  /** Пусто — галереи нет; иначе 3–8 фото */
  gallery: ImageAsset[];
  /** Нет — раздела «Полезно знать» нет */
  info?: { heading: string; facts: KeyServiceFact[] };
  cta: ExpandedCta;
}

export interface ExpandedPromo {
  slug: string;
  href: string;
  label?: string;
  title: string;
  /** Короткое описание карточки — показывается целиком */
  teaser: string;
  /** Своё фото промо, иначе фото первого экрана */
  image: ImageAsset;
  /** Первые SERVICE_PUBLIC_LIMITS.keyCardFacts фактов услуги — те же, что на первом экране страницы */
  facts: KeyServiceFact[];
}

interface Row {
  id: string;
  name: string;
  price: number;
  unit: ServiceUnit;
  is_active: number;
  display_name: string | null;
  slug: string | null;
  page_label: string | null;
  page_title: string | null;
  page_intro: string | null;
  about_heading: string | null;
  about_text: string | null;
  features_heading: string | null;
  info_heading: string | null;
  page_cta: string;
  promo_label: string | null;
  promo_title: string | null;
  promo_teaser: string | null;
}

const COLUMNS = `id, name, price, unit, is_active, display_name, slug, page_label, page_title, page_intro, about_heading,
  about_text, features_heading, info_heading, page_cta, promo_label, promo_title, promo_teaser`;
const SHOWN = "public_visible = 1 AND representation = 'expanded' AND slug IS NOT NULL";

interface Photo {
  src: string;
  focal: string | null;
  alt: string | null;
}

function slotPhotos(id: string, slot: PageMediaSlot): Photo[] {
  return db
    .prepare(
      `SELECT m.path AS src, m.focal, l.alt FROM service_page_media l JOIN media m ON m.id = l.media_id
       WHERE l.service_id = ? AND l.slot = ? ORDER BY l.sort_order, l.media_id`
    )
    .all(id, slot) as Photo[];
}

/** Фото на сайте: подпись места, а не заданная — подпись по умолчанию этого места */
function asset(photo: Photo, fallbackAlt: string): ImageAsset {
  return { src: photo.src, alt: photo.alt?.trim() ? photo.alt : fallbackAlt, ...(photo.focal ? { focal: photo.focal } : {}) };
}

const text = (value: string | null) => (value?.trim() ? value.trim() : undefined);

interface Loaded {
  page: ExpandedServicePage;
  promo: ExpandedPromo;
}

/** Страница и промо услуги или null, если показывать её нельзя */
function loadExpanded(row: Row): Loaded | null {
  if (!row.slug) return null;
  const hero = slotPhotos(row.id, "hero");
  const gallery = slotPhotos(row.id, "gallery");
  const featureRows = db
    .prepare(
      `SELECT f.title, f.description, f.fact, f.alt, m.path AS src, m.focal FROM service_features f
       LEFT JOIN media m ON m.id = f.media_id WHERE f.service_id = ? ORDER BY f.sort_order`
    )
    .all(row.id) as { title: string | null; description: string | null; fact: string | null; alt: string | null; src: string | null; focal: string | null }[];
  const infoFacts = factsOf(row, "service_info_facts");
  const problems = expandedProblems({
    texts: {
      intro: row.page_intro,
      aboutHeading: row.about_heading,
      aboutText: row.about_text,
      featuresHeading: row.features_heading,
      infoHeading: row.info_heading,
      promoTeaser: row.promo_teaser,
    },
    heroCount: hero.length,
    galleryCount: gallery.length,
    features: featureRows.map((feature) => ({ title: feature.title, description: feature.description, hasImage: feature.src !== null })),
    infoFactsCount: infoFacts.length,
  });
  if (problems.length > 0) return null;

  const title = resolveTitle(row.page_title, row.display_name, row.name);
  const heroImage = asset(hero[0]!, title);
  const about = slotPhotos(row.id, "about")[0];
  const promoPhoto = slotPhotos(row.id, "promo")[0];
  const promoTitle = resolveTitle(row.promo_title, row.display_name, row.name);
  const aboutHeading = row.about_heading!.trim();
  const infoHeading = text(row.info_heading);

  const facts = factsOf(row);
  const page: ExpandedServicePage = {
    slug: row.slug,
    title,
    ...(text(row.page_label) ? { label: text(row.page_label) } : {}),
    intro: row.page_intro!.trim(),
    heroImage,
    facts,
    about: { heading: aboutHeading, text: row.about_text!.trim(), ...(about ? { image: asset(about, aboutHeading) } : {}) },
    features: {
      heading: row.features_heading!.trim(),
      items: featureRows.map((feature) => {
        const featureTitle = feature.title!.trim();
        return {
          title: featureTitle,
          description: feature.description!.trim(),
          ...(text(feature.fact) ? { fact: text(feature.fact) } : {}),
          // Готовность уже проверила: у каждого пункта есть фото
          image: asset({ src: feature.src!, focal: feature.focal, alt: feature.alt }, featureTitle),
        };
      }),
    },
    gallery: gallery.map((photo, index) => asset(photo, `${title} — фото ${index + 1}`)),
    ...(infoFacts.length > 0 && infoHeading ? { info: { heading: infoHeading, facts: infoFacts } } : {}),
    cta: row.page_cta === "contact" ? "contact" : "none",
  };
  const promo: ExpandedPromo = {
    slug: row.slug,
    href: `/services/${row.slug}`,
    ...(text(row.promo_label) ? { label: text(row.promo_label) } : {}),
    title: promoTitle,
    teaser: row.promo_teaser!.trim(),
    image: promoPhoto ? asset(promoPhoto, promoTitle) : heroImage,
    facts: facts.slice(0, SERVICE_PUBLIC_LIMITS.keyCardFacts),
  };
  return { page, promo };
}

/** Промо на странице «Услуги» в порядке владельца (expanded_sort_order); не больше трёх держит запись */
export function getExpandedPromos(): ExpandedPromo[] {
  const rows = db.prepare(`SELECT ${COLUMNS} FROM services WHERE ${SHOWN} ORDER BY expanded_sort_order IS NULL, expanded_sort_order, id`).all() as Row[];
  return rows.flatMap((row) => {
    const loaded = loadExpanded(row);
    return loaded ? [loaded.promo] : [];
  });
}

/**
 * Страница расширенной услуги по адресу. Нет такого адреса, услуга скрыта, другое представление
 * или не хватает обязательного — null (страница отдаёт «не найдено», ничего из черновика не видно)
 */
export function getExpandedServicePage(slug: string): ExpandedServicePage | null {
  const row = db.prepare(`SELECT ${COLUMNS} FROM services WHERE ${SHOWN} AND slug = ?`).get(slug) as Row | undefined;
  return row ? (loadExpanded(row)?.page ?? null) : null;
}
