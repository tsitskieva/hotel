/**
 * Раскладка ключевых услуг. На lg+: пары по строкам с чередованием 55/45 → 45/55
 * (11 и 9 колонок из 20). На tablet (md): те же пары ровными половинами — столбик из крупных
 * карточек во всю ширину растягивал страницу вдвое. На mobile — одна колонка.
 * Нечётная последняя услуга занимает всю строку, поэтому ни при каком количестве не остаётся
 * пустой ячейки: 1 — одна широкая, 2 — пара, 3 — пара + широкая,
 * 4 — две пары, 5 — две пары + широкая и так далее.
 */
export type FeaturedSpan = "wide" | "narrow" | "full";

export function featuredSpan(index: number, count: number): FeaturedSpan {
  if (count % 2 === 1 && index === count - 1) return "full";
  const firstInRow = index % 2 === 0;
  const evenRow = Math.floor(index / 2) % 2 === 0;
  return evenRow === firstInRow ? "wide" : "narrow";
}

/* Полные строки классов — Tailwind находит их в исходнике только целиком. */
export const featuredSpanClass: Record<FeaturedSpan, string> = {
  wide: "md:col-span-1 lg:col-span-11",
  narrow: "md:col-span-1 lg:col-span-9",
  full: "md:col-span-2 lg:col-span-20",
};

/**
 * Пропорции фото подобраны так, чтобы в паре 11:9 оба фото были одной высоты:
 * 2/1 × 9/11 = 18/11. На tablet ячейки пары равны, на mobile пар нет — у всех 2/1.
 * Фото ниже прежнего 3/2: под ним в карточке текст и факты (правка C6, по референсу владельца).
 * Широкая карточка во всю строку на lg горизонтальная — фото во всю высоту (ServiceCard).
 */
export const featuredMediaClass: Record<FeaturedSpan, string> = {
  wide: "aspect-[2/1]",
  narrow: "aspect-[2/1] lg:aspect-[18/11]",
  full: "aspect-[2/1]",
};
