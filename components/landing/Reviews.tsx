import { ReviewHighlightGlyph } from "@/components/landing/ReviewIcons";
import { ReviewsCarousel } from "@/components/landing/ReviewsCarousel";
import { REVIEWS_SECTION_ID, getReviewsView } from "@/lib/reviews";

/**
 * Компактный блок доверия: слева заголовок, в центре рейтинг площадки со ссылкой на все отзывы, справа темы отзывов,
 * ниже карточки с ручным переключением. Все данные — из `getReviewsView()` (lib/reviews.ts), тот же читатель,
 * что у /about: рейтинг, число и дата общие. Подписи площадки выводятся всегда; ссылка «Все отзывы на…» под рейтингом — только при настоящем `allReviews.url`. Дата актуальности на главной не показывается.
 * Секция сохраняет `id` (якорь `/#reviews` с /about); шапку при якоре учитывает глобальный `scroll-padding-top`.
 */
export function Reviews() {
  const view = getReviewsView();
  const { rating, highlights, cta } = view;

  return (
    <section id={REVIEWS_SECTION_ID} className="px-6 md:px-12 pt-10 md:pt-14 pb-12 md:pb-16 lg:flex lg:min-h-[calc(100dvh-var(--header-height))] lg:flex-col lg:justify-center">
      {/* От lg секция не ниже экрана за вычетом шапки (`--header-height`, тот же источник, что у scroll-padding-top): лишняя высота уходит во внешние
          отступы (justify-center), карточки и промежуток до стрелок не растягиваются; при низком окне секция растёт по содержимому. Ниже lg — естественная высота. */}
      <div className="mx-auto w-full max-w-[var(--container-width)]">
        <div className="grid grid-cols-1 gap-8 lg:grid-cols-[minmax(0,1fr)_auto_minmax(0,1.15fr)] lg:gap-0 lg:items-center">
          <div className="lg:pr-8">
            <p className="uppercase tracking-wide text-sm text-accent-deep mb-2">{view.eyebrow}</p>
            <h2 className="text-3xl md:text-4xl font-semibold leading-[1.15] max-w-[560px] mb-3 md:mb-4">
              {view.heading}
            </h2>
            {view.intro && <p className="opacity-70 max-w-[560px]">{view.intro}</p>}
          </div>

          {rating && (
            <div className="lg:border-l lg:border-foreground/10 lg:px-8 xl:px-10">
              <div className="flex items-center gap-5 lg:block">
                <p className="font-heading text-accent text-6xl md:text-7xl leading-none">
                  <span className="sr-only">Рейтинг </span>
                  {rating.value}
                </p>
                {/* Дата актуальности (`rating.asOf`) хранится в данных и читается на /about, на главной не показывается. */}
                <p className="text-sm text-foreground/70 leading-relaxed lg:mt-3">
                  {rating.source && (
                    <>
                      {rating.source}
                      <br />
                    </>
                  )}
                  {rating.count}
                </p>
              </div>

              {cta && (
                <a
                  href={cta.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label={`${cta.label} — ${cta.source} (откроется в новой вкладке)`}
                  className="group mt-3 inline-flex min-h-11 items-center gap-2 rounded-sm text-sm font-medium text-accent-deep
                    hover:underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-accent"
                >
                  {cta.label}
                  <span aria-hidden className="transition-transform duration-300 group-hover:translate-x-1">
                    →
                  </span>
                </a>
              )}
            </div>
          )}

          {highlights.length > 0 && (
            <div className={rating ? "lg:border-l lg:border-foreground/10 lg:pl-8 xl:pl-10" : ""}>
              <p className="text-base md:text-lg font-medium mb-3">{view.highlightsLabel}</p>
              <ul className="flex flex-wrap gap-2">
                {highlights.map((highlight) => (
                  <li
                    key={highlight.label}
                    className="inline-flex min-w-0 items-center gap-2 rounded-full border border-foreground/10 bg-card px-4 py-2 text-sm"
                  >
                    {highlight.icon && <ReviewHighlightGlyph name={highlight.icon} className="h-5 w-5 shrink-0 text-accent" />}
                    <span className="min-w-0">{highlight.label}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>

        <ReviewsCarousel reviews={view.reviews} className="mt-8 md:mt-10" />
      </div>
    </section>
  );
}
