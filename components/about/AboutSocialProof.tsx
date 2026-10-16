import { Button } from "@/components/ui/Button";
import { Reveal } from "@/components/about/Reveal";
import { SECTION_GAP } from "@/components/about/spacing";
import type { AboutSocialProofView } from "@/lib/aboutPage";

interface Props {
  heading: string;
  ctaLabel: string;
  view: AboutSocialProofView;
  highlightsLabel: string;
}

/**
 * Компактная горизонтальная полоса без обрамляющих линий: рейтинг с пятью звёздочками под числом, «на основе N
 * отзывов на <площадка>», дата «по данным на…», до четырёх тем и справа (на lg+) кнопка «Читать отзывы». Всё — из
 * `reviewsShowcase`, второго набора значений нет. Число без площадки и даты ничего не утверждает, поэтому они
 * выводятся вместе с ним; «на основе N отзывов» — только если число отзывов есть в данных. Название площадки — из данных рейтинга; внешняя
 * ссылка — только при настоящем `allReviews.url`.
 *
 * Звёзды — декоративный ряд из пяти (aria-hidden): точное значение читает экранный диктор из числа («Рейтинг 4,8»),
 * пять отдельных символов не озвучиваются. Кнопка ведёт на секцию отзывов главной (`/#reviews`, id задан константой
 * REVIEWS_SECTION_ID в lib/reviews.ts; шапку учитывает глобальный `scroll-padding-top` у html); на главной секции нет — кнопки нет.
 * Внешняя ссылка на страницу отеля на площадке (`allReviews`) выводится дополнительно, только если адрес есть в данных.
 * На мобильном рейтинг, темы и кнопка идут друг под другом.
 */
export function AboutSocialProof({ heading, ctaLabel, view, highlightsLabel }: Props) {
  const { rating, highlights, reviewsHref, sourceLink } = view;
  return (
    <section aria-labelledby="about-proof-heading" className={`px-6 md:px-12 ${SECTION_GAP}`}>
      <div className="max-w-[var(--container-width)] mx-auto">
        <h2 id="about-proof-heading" className="text-3xl md:text-4xl font-semibold mb-4 md:mb-5">
          {heading}
        </h2>
        <Reveal className="flex flex-col gap-5 lg:flex-row lg:items-center lg:gap-6">
          {rating && (
            <div className="flex items-center gap-4 lg:shrink-0">
              <div>
                <p className="font-heading text-5xl leading-none text-accent-deep">
                  <span className="sr-only">Рейтинг </span>
                  {rating.value}
                </p>
                <p aria-hidden className="mt-2 text-xs leading-none tracking-[3px] text-accent">
                  ★★★★★
                </p>
              </div>
              <p className="text-sm leading-relaxed text-foreground/70">
                {[rating.count ? `на основе ${rating.count}` : "", rating.source ?? ""].filter(Boolean).join(" ")}
                <br />
                {rating.asOf}
              </p>
            </div>
          )}

          {highlights.length > 0 && (
            <div className="min-w-0 lg:flex-1">
              <p className="mb-2 text-sm text-foreground/70">{highlightsLabel}</p>
              <ul className="flex flex-wrap gap-2">
                {highlights.map((highlight) => (
                  <li key={highlight} className="rounded-full border border-foreground/15 px-3 py-1.5 text-sm">
                    {highlight}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {(reviewsHref || sourceLink) && (
            <div className="flex flex-col items-start gap-3 lg:ml-auto lg:shrink-0 lg:items-end">
              {reviewsHref && (
                <Button href={reviewsHref} variant="outline" className="group gap-3">
                  {ctaLabel}
                  <span aria-hidden className="transition-transform duration-300 group-hover:translate-x-1">
                    →
                  </span>
                </Button>
              )}
              {sourceLink && (
                <a
                  href={sourceLink.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label={`${sourceLink.label}: ${sourceLink.source} (откроется в новой вкладке)`}
                  className="group inline-flex items-center gap-2 rounded-sm text-sm font-medium text-accent-deep
                    focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-accent"
                >
                  {sourceLink.label}
                  <span aria-hidden className="transition-transform duration-300 group-hover:translate-x-1">
                    →
                  </span>
                </a>
              )}
            </div>
          )}
        </Reveal>
      </div>
    </section>
  );
}
