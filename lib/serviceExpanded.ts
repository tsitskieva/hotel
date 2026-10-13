import { serviceFactsProblem, type ServiceFactChoice, type ServiceFactsProblem } from "@/lib/servicePublicRules";
import type { ServicePopupAction } from "@/lib/serviceFields";

/**
 * Расширенная услуга (C8): та же услуга, у которой есть собственная страница /services/<slug> и
 * промо-блок на странице «Услуги». Промо и страница — представления одной услуги, а не отдельные
 * сущности. Чистый модуль без базы: им пользуются запись (lib/db/services.ts), сайт
 * (lib/expandedServices.ts) и редактор — одно правило готовности на всех.
 *
 * Шаблон страницы фиксированный: хлебные крошки → первый экран → «О услуге» → «Что входит» →
 * необязательные «Галерея», «Полезно знать», финальная кнопка «Связаться с отелем». Своих секций,
 * их порядка и шаблонов нет.
 */

export const EXPANDED_LIMITS = {
  label: 60,
  title: 120,
  intro: 600,
  aboutHeading: 120,
  aboutText: 4000,
  featuresHeading: 120,
  featuresMin: 2,
  featuresMax: 6,
  featureTitle: 80,
  featureDescription: 300,
  featureFact: 60,
  galleryMin: 3,
  galleryMax: 8,
  infoHeading: 120,
  infoMin: 1,
  infoMax: 6,
  /** Значение факта «Полезно знать»: длиннее, чем у факта первого экрана — у секции больше места */
  infoValue: 200,
  promoLabel: 60,
  promoTitle: 120,
  promoTeaser: 400,
  /** Общий заголовок промо-блока (несколько расширенных) */
  introLabel: 60,
  introHeading: 120,
  /** Подпись фото на месте показа — как у фото услуги */
  alt: 200,
} as const;

/** Места одиночных фото и галерея страницы; фото «Что входит» — у каждого пункта */
export const PAGE_MEDIA_SLOTS = ["hero", "about", "promo", "gallery"] as const;
export type PageMediaSlot = (typeof PAGE_MEDIA_SLOTS)[number];

export const PAGE_MEDIA_MAX: Record<PageMediaSlot, number> = {
  hero: 1,
  about: 1,
  promo: 1,
  gallery: EXPANDED_LIMITS.galleryMax,
};

/** Финальная кнопка страницы — тот же набор, что у окна подробностей: ничего или «Связаться с отелем» */
export type ExpandedCta = ServicePopupAction;

/** Тексты страницы и промо. Пустое — null */
export interface ExpandedTexts {
  /** Надзаголовок первого экрана */
  label: string | null;
  /** H1; null — заголовок на сайте (display_name), иначе название */
  title: string | null;
  intro: string | null;
  aboutHeading: string | null;
  aboutText: string | null;
  featuresHeading: string | null;
  infoHeading: string | null;
  cta: ExpandedCta;
  promoLabel: string | null;
  /** Заголовок промо; null — заголовок на сайте, иначе название */
  promoTitle: string | null;
  promoTeaser: string | null;
}

export const EMPTY_EXPANDED_TEXTS: ExpandedTexts = {
  label: null,
  title: null,
  intro: null,
  aboutHeading: null,
  aboutText: null,
  featuresHeading: null,
  infoHeading: null,
  cta: "none",
  promoLabel: null,
  promoTitle: null,
  promoTeaser: null,
};

/** Пункт «Что входит». Пустые название и описание допустимы только у черновика */
export interface ServiceFeature {
  title: string | null;
  description: string | null;
  /** Один короткий текстовый факт без иконки */
  fact: string | null;
  mediaId: number | null;
  /** Подпись фото в этом пункте; null — название пункта */
  alt: string | null;
}

/** Нормализованный пункт: обрезка краёв, пустое — null, без фото подписи нет */
export function normalizeFeature(feature: ServiceFeature): ServiceFeature {
  const text = (value: string | null) => {
    const trimmed = (value ?? "").trim();
    return trimmed === "" ? null : trimmed;
  };
  return {
    title: text(feature.title),
    description: text(feature.description),
    fact: text(feature.fact),
    mediaId: feature.mediaId,
    alt: feature.mediaId === null ? null : text(feature.alt),
  };
}

export function sameFeatures(a: readonly ServiceFeature[], b: readonly ServiceFeature[]): boolean {
  const key = (list: readonly ServiceFeature[]) =>
    JSON.stringify(list.map((f) => [f.title, f.description, f.fact, f.mediaId, f.alt]));
  return key(a.map(normalizeFeature)) === key(b.map(normalizeFeature));
}

export type ExpandedProblem =
  | "hero_image_required"
  | "intro_required"
  | "about_heading_required"
  | "about_text_required"
  | "features_heading_required"
  /** «Что входит» — не от 2 до 6 пунктов */
  | "features_count"
  /** У пункта нет названия или описания */
  | "feature_incomplete"
  /** У пункта нет фото (обязательно для показа, C8-доработка) */
  | "feature_image_required"
  /** Галерея — 0 или от 3 до 8 фото */
  | "gallery_count"
  /** «Полезно знать» используется (есть факты), а заголовка нет */
  | "info_heading_required"
  | "promo_teaser_required";

/** Итоговое состояние расширенной услуги, достаточное для проверки готовности */
export interface ExpandedReadinessInput {
  texts: Pick<ExpandedTexts, "intro" | "aboutHeading" | "aboutText" | "featuresHeading" | "infoHeading" | "promoTeaser">;
  heroCount: number;
  galleryCount: number;
  features: readonly ReadinessFeature[];
  infoFactsCount: number;
}

/** Пункт для проверки готовности: тексты и есть ли фото (подставных фото нет — заглушка не считается) */
export interface ReadinessFeature {
  title: string | null;
  description: string | null;
  hasImage: boolean;
}

/** Номера пунктов (с 1), у которых нет фото, — чтобы сказать владельцу, какой именно */
export function featuresWithoutImage(features: readonly Pick<ReadinessFeature, "hasImage">[]): number[] {
  return features.flatMap((feature, index) => (feature.hasImage ? [] : [index + 1]));
}

const filled = (value: string | null | undefined) => Boolean(value?.trim());

/**
 * Чего не хватает, чтобы показать расширенную услугу на сайте — промо и страница готовы или не
 * готовы вместе. Пустой список — готова. H1 есть всегда (название услуги обязательно), адрес
 * назначает запись. Фото первого экрана — только своё: заглушка его не заменяет.
 */
export function expandedProblems(input: ExpandedReadinessInput): ExpandedProblem[] {
  const problems: ExpandedProblem[] = [];
  if (input.heroCount < 1) problems.push("hero_image_required");
  if (!filled(input.texts.intro)) problems.push("intro_required");
  if (!filled(input.texts.aboutHeading)) problems.push("about_heading_required");
  if (!filled(input.texts.aboutText)) problems.push("about_text_required");
  if (!filled(input.texts.featuresHeading)) problems.push("features_heading_required");
  const featureCount = input.features.length;
  if (featureCount < EXPANDED_LIMITS.featuresMin || featureCount > EXPANDED_LIMITS.featuresMax) problems.push("features_count");
  if (input.features.some((feature) => !filled(feature.title) || !filled(feature.description))) problems.push("feature_incomplete");
  if (input.features.some((feature) => !feature.hasImage)) problems.push("feature_image_required");
  if (input.galleryCount > 0 && (input.galleryCount < EXPANDED_LIMITS.galleryMin || input.galleryCount > EXPANDED_LIMITS.galleryMax)) {
    problems.push("gallery_count");
  }
  if (input.infoFactsCount > 0 && !filled(input.texts.infoHeading)) problems.push("info_heading_required");
  if (!filled(input.texts.promoTeaser)) problems.push("promo_teaser_required");
  return problems;
}

/** Факты «Полезно знать»: тот же справочник и те же правила, что у фактов первого экрана, свои лимиты */
export function infoFactsProblem(facts: readonly ServiceFactChoice[], isActive: boolean): ServiceFactsProblem | null {
  return serviceFactsProblem(facts, isActive, { max: EXPANDED_LIMITS.infoMax, valueMax: EXPANDED_LIMITS.infoValue });
}

/** Что не так, словами владельца — для отказа записи и подсказок редактора */
export const EXPANDED_PROBLEM_TEXT: Record<ExpandedProblem, string> = {
  hero_image_required: "фото первого экрана",
  intro_required: "вводный текст первого экрана",
  about_heading_required: "заголовок раздела «Об услуге»",
  about_text_required: "описание в разделе «Об услуге»",
  features_heading_required: "заголовок раздела с пунктами",
  features_count: `от ${EXPANDED_LIMITS.featuresMin} до ${EXPANDED_LIMITS.featuresMax} пунктов в разделе с пунктами`,
  feature_incomplete: "название и описание у каждого пункта",
  feature_image_required: "фото у каждого пункта",
  gallery_count: `в галерее 0 или от ${EXPANDED_LIMITS.galleryMin} до ${EXPANDED_LIMITS.galleryMax} фото`,
  info_heading_required: "заголовок раздела «Полезно знать» (или уберите его факты)",
  promo_teaser_required: "текст промо-блока на странице «Услуги»",
};

/** Заголовок на сайте: своё значение места → заголовок на сайте → название услуги */
export function resolveTitle(own: string | null | undefined, displayName: string | null | undefined, name: string): string {
  if (own?.trim()) return own.trim();
  if (displayName?.trim()) return displayName.trim();
  return name;
}

/** Общий заголовок промо-блока по умолчанию (C8). Владелец меняет в одном месте — для всех услуг */
export const EXPANDED_INTRO_DEFAULT = {
  label: "БОЛЬШЕ, ЧЕМ УСЛУГА",
  heading: "Особые возможности отеля",
} as const;

export interface ExpandedIntro {
  /** Надзаголовок; null — без него */
  label: string | null;
  heading: string;
}
