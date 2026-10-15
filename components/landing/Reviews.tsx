"use client";

import type { ReactNode } from "react";
import { motion } from "motion/react";
import { siteConfig } from "@/config/site.config";
import { Button } from "@/components/ui/Button";
import { fadeUpVariants } from "@/components/landing/motionVariants";
import { REVIEWS_SECTION_ID } from "@/lib/reviews";
import type { Review } from "@/types";

/** Шкала по умолчанию. Островок и Booking ставят оценки из десяти — тогда ratingScale задан. */
const DEFAULT_RATING_SCALE = 5;

/**
 * Разделители между колонками рисуются границей самого отзыва, а не divide-x у сетки:
 * divide-x вешает границу на каждый элемент кроме первого, и на второй строке отзыв
 * получал бы вертикальную черту у левого края страницы. nth-child знает про колонки
 * и гасит границу у первого отзыва в каждой строке. Классы записаны строками целиком:
 * собранное в рантайме имя класса Tailwind не видит.
 */
const COLUMN_RULES: Record<1 | 2 | 3, string> = {
  1: "",
  2:
    "lg:border-l lg:border-foreground/10 lg:pl-7 " +
    "lg:[&:nth-child(2n+1)]:border-l-0 lg:[&:nth-child(2n+1)]:pl-0",
  3:
    "lg:border-l lg:border-foreground/10 lg:pl-7 " +
    "lg:[&:nth-child(3n+1)]:border-l-0 lg:[&:nth-child(3n+1)]:pl-0",
};

const GRID_COLUMNS: Record<1 | 2 | 3, string> = {
  1: "grid-cols-1 max-w-[640px]",
  2: "grid-cols-1 md:grid-cols-2",
  3: "grid-cols-1 md:grid-cols-2 lg:grid-cols-3",
};

/**
 * Звёзды рисуются только там, где их можно нарисовать честно: пятибалльная шкала и целая
 * оценка. Десятибалльная оценка и половинки выводятся числом — ряд из пяти звёзд под
 * «9 из 10» врал бы молча.
 */
function Rating({ review, className = "" }: { review: Review; className?: string }) {
  if (review.rating === undefined) return null;

  const scale = review.ratingScale ?? DEFAULT_RATING_SCALE;
  const label = `${review.rating.toLocaleString("ru-RU")} из ${scale}`;
  // Оценка вне шкалы — забытый ratingScale при адаптации. Такая строка выводится числом:
  // "★".repeat отрицательного числа бросает RangeError и роняет всю страницу из-за опечатки.
  const drawStars =
    scale === DEFAULT_RATING_SCALE &&
    Number.isInteger(review.rating) &&
    review.rating >= 0 &&
    review.rating <= scale;

  // Цифра — цветом основного текста: акцент на светлом фоне даёт 3,87:1, а мелкому тексту
  // нужно 4,5:1. Звёзды ниже остаются акцентными — это графика, к ней применяется порог 3:1.
  if (!drawStars) {
    return <span className={`text-sm font-semibold text-foreground ${className}`}>{label}</span>;
  }

  return (
    <span className={`text-accent text-sm tracking-[2px] ${className}`} role="img" aria-label={label}>
      {"★".repeat(review.rating)}
      <span className="opacity-30">{"★".repeat(scale - review.rating)}</span>
    </span>
  );
}

// Источник набран мелким кеглем, поэтому при наведении акцентом красится только подчёркивание,
// а сам текст становится контрастнее, а не цветнее.
const sourceLinkClass =
  "underline decoration-foreground/25 underline-offset-2 hover:text-foreground hover:decoration-accent " +
  "transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";

/**
 * Площадка отзыва. Есть прямая ссылка — источник кликабельный, нет — обычный текст.
 * На страницы-заглушки /info/* здесь не ведут: они про разделы сайта, а не про площадки.
 */
function ReviewSource({ review }: { review: Review }) {
  if (!review.url) return <>{review.source}</>;

  return (
    <a
      href={review.url}
      target="_blank"
      rel="noopener noreferrer"
      className={sourceLinkClass}
      aria-label={`${review.source}: читать этот отзыв на площадке (откроется в новой вкладке)`}
    >
      {review.source}
    </a>
  );
}

/** Строка подписи: непустые части через разделитель. Пустых точек-разделителей не бывает. */
function MetaLine({ parts, className = "" }: { parts: ReactNode[]; className?: string }) {
  const shown = parts.filter((part) => part !== null && part !== undefined && part !== "");

  return (
    <p className={className}>
      {shown.map((part, index) => (
        <span key={index}>
          {index > 0 ? " · " : null}
          {part}
        </span>
      ))}
    </p>
  );
}

export function Reviews() {
  const { reviewsShowcase, business } = siteConfig;
  const { featured, aggregateRating, highlights, reviews, allReviews } = reviewsShowcase;

  // Оба блока правой колонки могут отсутствовать — тогда секция идёт одной колонкой,
  // а не оставляет две пятых ширины пустыми.
  const hasAside = Boolean(aggregateRating) || highlights.length > 0;
  const columns: 1 | 2 | 3 = reviews.length === 1 ? 1 : reviews.length === 2 ? 2 : 3;

  return (
    <section id={REVIEWS_SECTION_ID} className="px-6 md:px-12 pt-10 md:pt-14 pb-20">
      <div className="max-w-[var(--container-width)] mx-auto">
        <div
          className={`grid grid-cols-1 gap-x-20 gap-y-12 ${hasAside ? "lg:grid-cols-[3fr_2fr]" : ""}`}
        >
          <motion.div initial="hidden" whileInView="show" viewport={{ once: true, amount: 0.2 }}>
            <motion.div variants={fadeUpVariants} custom={0}>
              <p className="uppercase tracking-wide text-sm text-accent mb-2">{reviewsShowcase.eyebrow}</p>
              <h2 className="text-3xl md:text-4xl font-semibold leading-[1.15] max-w-[560px] mb-4">
                {reviewsShowcase.heading}
              </h2>
            </motion.div>

            <motion.p
              className={`opacity-70 max-w-[480px] ${featured ? "mb-10 md:mb-12" : ""}`}
              variants={fadeUpVariants}
              custom={0.08}
            >
              {reviewsShowcase.intro}
            </motion.p>

            {featured && (
              <motion.blockquote variants={fadeUpVariants} custom={0.16}>
                <div className="flex items-start gap-4 mb-5">
                  <span className="font-heading text-accent/40 text-5xl md:text-[56px] leading-none" aria-hidden>
                    «
                  </span>
                  <span className="flex-1 h-px bg-foreground/15 mt-[32px] md:mt-[37px]" aria-hidden />
                </div>
                <p className="text-2xl md:text-[26px] leading-[1.5] text-foreground">{featured.text}</p>
                <footer className="mt-5 md:mt-6">
                  <cite className="not-italic font-semibold text-base block">{featured.name}</cite>
                  <Rating review={featured} className="block mt-2" />
                  <MetaLine
                    className="text-sm opacity-70 mt-1"
                    parts={[featured.context, <ReviewSource key="source" review={featured} />, featured.date]}
                  />
                </footer>
              </motion.blockquote>
            )}
          </motion.div>

          {hasAside && (
            <motion.div initial="hidden" whileInView="show" viewport={{ once: true, amount: 0.2 }}>
              {aggregateRating && (
                <>
                  <motion.div variants={fadeUpVariants} custom={0}>
                    <p className="font-heading text-accent text-7xl md:text-8xl leading-none">
                      {aggregateRating.value}
                    </p>
                    {/* Число без площадки и без даты ничего не утверждает, поэтому они обязательны. */}
                    <p className="text-sm opacity-70 mt-4 leading-relaxed">
                      {aggregateRating.source}
                      {aggregateRating.count && (
                        <>
                          <br />
                          {aggregateRating.count}
                        </>
                      )}
                      <br />
                      {aggregateRating.asOf}
                    </p>
                  </motion.div>

                  {highlights.length > 0 && <div className="h-px bg-foreground/10 my-8" aria-hidden />}
                </>
              )}

              {highlights.length > 0 && (
                <>
                  <motion.p className="text-base md:text-lg font-medium mb-5" variants={fadeUpVariants} custom={0.08}>
                    {reviewsShowcase.highlightsLabel}
                  </motion.p>

                  <div className="flex flex-col gap-y-4">
                    {highlights.flatMap((highlight, index) => [
                      <motion.div
                        key={`highlight-${highlight}`}
                        className="flex items-center gap-4"
                        variants={fadeUpVariants}
                        custom={0.12 + index * 0.08}
                      >
                        <span className="w-10 shrink-0 text-accent font-heading text-3xl md:text-4xl">
                          {String(index + 1).padStart(2, "0")}
                        </span>
                        <span className="self-stretch w-px bg-foreground/15 shrink-0" aria-hidden />
                        <p className="text-base md:text-lg">{highlight}</p>
                      </motion.div>,
                      <div key={`highlight-divider-${highlight}`} className="h-px bg-foreground/10" aria-hidden="true" />,
                    ])}
                  </div>
                </>
              )}
            </motion.div>
          )}
        </div>

        {reviews.length > 0 && (
          <>
            <div className="h-px bg-foreground/10 mt-8 md:mt-12" aria-hidden />

            <motion.div
              className={`grid gap-10 md:gap-14 mt-8 md:mt-12 ${GRID_COLUMNS[columns]}`}
              initial="hidden"
              whileInView="show"
              viewport={{ once: true, amount: 0.15 }}
            >
              {reviews.map((review, index) => (
                <motion.div
                  // Порядок отзывов задан конфигом и не меняется в рантайме, поэтому индекс
                  // в ключе безопаснее пары «имя + площадка»: два Дмитрия за один месяц бывают.
                  key={`${index}-${review.name}`}
                  // h-full + mt-auto у подписи: короткий и длинный отзыв стоят рядом,
                  // а их подписи остаются на одной линии.
                  className={`flex flex-col h-full ${COLUMN_RULES[columns]}`}
                  variants={fadeUpVariants}
                  custom={index * 0.09}
                >
                  <span className="text-accent/60 font-heading text-2xl md:text-[28px] leading-none" aria-hidden>
                    «
                  </span>
                  <p className="text-sm md:text-base opacity-80 leading-[1.5] mt-4">{review.text}</p>
                  <div className="mt-auto pt-4">
                    <div className="flex items-center gap-3">
                      <Rating review={review} />
                      <span className="text-sm opacity-70">
                        {review.context ? `${review.name}, ${review.context}` : review.name}
                      </span>
                    </div>
                    {/* Площадка и месяц с годом — чтобы отзыв читался как настоящий,
                        а не написанный отелем. Относительной давности здесь не бывает.
                        Непрозрачность 70, а не 55: это главное доказательство подлинности
                        отзыва, и оно не может быть самым бледным текстом в секции. */}
                    <MetaLine
                      className="text-xs opacity-70 mt-1.5"
                      parts={[<ReviewSource key="source" review={review} />, review.date]}
                    />
                  </div>
                </motion.div>
              ))}
            </motion.div>
          </>
        )}

        <div className="h-px bg-foreground/10 mt-12 md:mt-16" aria-hidden />

        <motion.div
          className="flex flex-col items-center gap-6 md:flex-row md:justify-center md:gap-12 mt-8 md:mt-10"
          initial="hidden"
          whileInView="show"
          viewport={{ once: true, amount: 0.3 }}
          variants={fadeUpVariants}
        >
          {allReviews && (
            <a
              href={allReviews.url}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={`${allReviews.label} об отеле «${business.name}» — ${allReviews.source} (откроется в новой вкладке)`}
              className="group inline-flex items-center gap-2 text-base font-medium text-foreground hover:text-accent transition"
            >
              {allReviews.label}
              <span
                aria-hidden
                className="text-accent text-lg leading-none transition-transform duration-300 group-hover:translate-x-1"
              >
                →
              </span>
            </a>
          )}

          <Button href="#booking-panel" className="shrink-0">
            {siteConfig.booking.cta.checkDates}
          </Button>
        </motion.div>
      </div>
    </section>
  );
}
