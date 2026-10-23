import { siteConfig } from "@/config/site.config";
import type { AggregateRating, Review, ReviewHighlight, ReviewsShowcase } from "@/types";

/** `id` секции отзывов на главной — цель якоря `/#reviews` (кнопка «Читать отзывы» на странице /about). Один источник для обеих сторон */
export const REVIEWS_SECTION_ID = "reviews";

/** Сколько отзывов и тем выводится: лишние в конфиге не показываются, недостающие не добиваются */
export const REVIEWS_MAX = 6;
export const REVIEW_HIGHLIGHTS_MAX = 4;
/** Тем на главной: основные (`highlights`) и дополнительные (`homeExtraHighlights`) вместе */
export const REVIEW_HOME_HIGHLIGHTS_MAX = 8;

const filled = (value: string | undefined | null): value is string => Boolean(value && value.trim());

export interface ReviewCardView {
  text: string;
  name: string;
  /** Целое 1–5; нет — звёзд нет */
  rating: number | null;
  date: string;
  /** Площадка под именем автора; нет — строки нет */
  source: string | null;
  avatar: string | null;
  /** Первая буква имени для круга без аватара */
  initial: string;
}

export interface ReviewsView {
  eyebrow: string;
  heading: string;
  intro: string;
  rating: { value: string; source: string | null; count: string | null; asOf: string } | null;
  highlightsLabel: string;
  highlights: ReviewHighlight[];
  /** Темы главной: `highlights` и затем дополнительные без повторов; /about их не читает */
  homeHighlights: ReviewHighlight[];
  reviews: ReviewCardView[];
  /** Внешняя ссылка под рейтингом: только при настоящей настроенной ссылке */
  cta: { label: string; url: string; source: string } | null;
}

/**
 * Рейтинг, каким его видит гость. Число, количество, площадка и дата общие для главной и /about — единый источник,
 * второго набора значений нет. Без значения или даты рейтинг не выводится: число без даты ничего не утверждает.
 */
export function resolveReviewsRating(rating: AggregateRating | undefined): ReviewsView["rating"] {
  if (!rating || !filled(rating.value) || !filled(rating.asOf)) return null;
  return {
    value: rating.value,
    source: filled(rating.source) ? rating.source : null,
    count: filled(rating.count) ? rating.count : null,
    asOf: rating.asOf,
  };
}

/** Адрес годится для внешней кнопки, только если это настоящая http(s)-ссылка */
function isWebUrl(value: string): boolean {
  try {
    const url = new URL(value.trim());
    return url.protocol === "https:" || url.protocol === "http:";
  } catch {
    return false;
  }
}

/**
 * Внешняя ссылка зависит только от адреса: нет адреса, подписи или адрес не http(s) — ссылки нет. Остальные подписи
 * источника (под именами, у рейтинга) от этого не зависят. Чей это отель, код проверить не может — адрес сверяет человек.
 */
export function resolveReviewsCta(link: ReviewsShowcase["allReviews"]): ReviewsView["cta"] {
  if (!link || !filled(link.url) || !filled(link.label) || !isWebUrl(link.url)) return null;
  return { label: link.label.trim(), url: link.url.trim(), source: link.source };
}

export function resolveReviewsHighlights(highlights: ReviewHighlight[]): ReviewHighlight[] {
  return highlights.filter((highlight) => filled(highlight.label)).slice(0, REVIEW_HIGHLIGHTS_MAX);
}

/** Темы главной: основные первыми, дополнительные следом; повтор по названию (без учёта регистра и краёв) отбрасывается */
export function resolveHomeHighlights(highlights: ReviewHighlight[], extra: ReviewHighlight[] = []): ReviewHighlight[] {
  const seen = new Set<string>();
  const result: ReviewHighlight[] = [];
  for (const highlight of [...resolveReviewsHighlights(highlights), ...extra]) {
    const key = highlight.label.trim().toLocaleLowerCase("ru-RU");
    if (!key || seen.has(key)) continue;
    seen.add(key);
    result.push(highlight);
  }
  return result.slice(0, REVIEW_HOME_HIGHLIGHTS_MAX);
}

function resolveReviewCard(review: Review): ReviewCardView {
  const rating =
    review.rating !== undefined && Number.isInteger(review.rating) && review.rating >= 1 && review.rating <= 5
      ? review.rating
      : null;
  const name = review.name.trim();
  return {
    text: review.text.trim(),
    name,
    rating,
    date: review.date,
    source: filled(review.source) ? review.source : null,
    avatar: filled(review.avatar) ? review.avatar : null,
    initial: (Array.from(name)[0] ?? "").toLocaleUpperCase("ru-RU"),
  };
}

/** Данные блока для вывода. Чистая функция — проверяется без конфига (`scripts/reviews-check.ts`) */
export function buildReviewsView(showcase: ReviewsShowcase): ReviewsView {
  return {
    eyebrow: showcase.eyebrow,
    heading: showcase.heading,
    intro: showcase.intro.trim(),
    rating: resolveReviewsRating(showcase.aggregateRating),
    highlightsLabel: showcase.highlightsLabel,
    highlights: resolveReviewsHighlights(showcase.highlights),
    homeHighlights: resolveHomeHighlights(showcase.highlights, showcase.homeExtraHighlights),
    reviews: showcase.reviews
      .filter((review) => filled(review.text) && filled(review.name))
      .slice(0, REVIEWS_MAX)
      .map(resolveReviewCard),
    cta: resolveReviewsCta(showcase.allReviews),
  };
}

export function getReviewsView(): ReviewsView {
  return buildReviewsView(siteConfig.reviewsShowcase);
}

/**
 * Отзывов нет — секция отзывов не рендерится вовсе, а соседние секции смыкаются без пустоты. Один отзыв — уже повод показать секцию, ноль — нет.
 *
 * Агрегированный рейтинг сам по себе секцию не оправдывает: число без отзывов
 * рассказывать нечем, и «Гости чаще всего отмечают» тогда не из чего выводить.
 */
export function hasReviews(): boolean {
  return getReviewsView().reviews.length > 0;
}
