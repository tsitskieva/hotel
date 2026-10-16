/**
 * Листание отзывов. Положение — индекс первого видимого отзыва, а не номер страницы: так при смене ширины
 * (три в ряд от lg, один ниже) позиция остаётся ближайшей логичной и пустой страницы не бывает.
 * Чистые функции — проверяются без браузера (`scripts/reviews-check.ts`).
 */

/** Ширина, от которой отзывы идут тройками: `lg` Tailwind. Класс `lg:` в разметке обязан совпадать с ней. */
export const REVIEWS_DESKTOP_QUERY = "(min-width: 1024px)";
export const REVIEWS_PER_PAGE_DESKTOP = 3;
export const REVIEWS_PER_PAGE_MOBILE = 1;

export function pageCount(total: number, perPage: number): number {
  return total > 0 ? Math.ceil(total / perPage) : 0;
}

/** Начало страницы, в которую попадает индекс. Индекс вне диапазона прижимается к границам. */
export function pageStart(index: number, total: number, perPage: number): number {
  if (total <= 0) return 0;
  const clamped = Math.min(Math.max(Math.trunc(index) || 0, 0), total - 1);
  return Math.floor(clamped / perPage) * perPage;
}

export function pageOf(index: number, total: number, perPage: number): number {
  return Math.floor(pageStart(index, total, perPage) / perPage);
}

export function canGoPrev(index: number, total: number, perPage: number): boolean {
  return pageStart(index, total, perPage) > 0;
}

export function canGoNext(index: number, total: number, perPage: number): boolean {
  return pageStart(index, total, perPage) + perPage < total;
}

/** Новое положение после шага на страницу вперёд (+1) или назад (−1); на границе остаётся на месте */
export function stepPage(index: number, total: number, perPage: number, direction: 1 | -1): number {
  const start = pageStart(index, total, perPage);
  const next = start + direction * perPage;
  return next < 0 || next >= total ? start : next;
}

/** Виден ли отзыв `cardIndex` при положении `index` */
export function isVisible(cardIndex: number, index: number, total: number, perPage: number): boolean {
  const start = pageStart(index, total, perPage);
  return cardIndex >= start && cardIndex < start + perPage;
}
