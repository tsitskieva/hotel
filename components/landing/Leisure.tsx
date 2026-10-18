"use client";

import Link from "next/link";
import { motion } from "motion/react";
import { siteConfig } from "@/config/site.config";
import { fadeUpVariants } from "@/components/landing/motionVariants";
import { CoverImage } from "@/components/layout/CoverImage";
import { useLeisurePopup } from "@/components/leisure/LeisurePopup";
import { leisureFactIcons } from "@/components/leisure/LeisureIcons";
import { ArrowRightIcon } from "@/components/services/ServiceIcons";
import type { LeisurePlaceView } from "@/types/leisure";

/**
 * «Идеи для вашего отдыха» на главной. Состав, порядок и публикация — выбор владельца (lib/homeLeisure.ts, 0–3 объекта), здесь
 * только раскладка: на lg+ первая идея — большая карточка слева (≈55%), остальные — справа одна над другой (≈45%); две идеи —
 * две равные карточки, одна — одна на всю ширину, пустых ячеек нет; ноль — секции нет. Ниже lg — горизонтальная карусель
 * одинаковых крупных карточек (одна и край следующей), ручное листание внутри карусели, страница вбок не уезжает.
 *
 * Карточка — фото на всю площадь, мягкое затемнение снизу, поверх: категория, название, один первый факт карточки и стрелка.
 * Вся карточка — одно действие (растянутый after-слой на заголовке): окно подробностей либо связанная страница, если она есть;
 * стрелка декоративна, вложенных кнопок нет. Фокус возвращает общее окно (LeisurePopupProvider). Высота фотосетки на lg+ ограничена
 * (clamp), секция занимает экран за вычетом шапки и центрирует содержимое; на низком окне растёт по содержимому без обрезки.
 */
export function Leisure({ places, allPlacesHref }: { places: LeisurePlaceView[]; allPlacesHref: string | null }) {
  const { location } = siteConfig;
  const popup = useLeisurePopup();
  if (places.length === 0) return null;
  const count = Math.min(places.length, 3);

  const layout = count === 3 ? "lg:grid-cols-[55fr_45fr] lg:grid-rows-2" : count === 2 ? "lg:grid-cols-2" : "lg:grid-cols-1";

  return (
    <section
      id="leisure"
      aria-labelledby="leisure-heading"
      className="overflow-x-clip px-6 py-16 md:px-12 md:py-20 lg:flex lg:min-h-[calc(100dvh-var(--header-height))] lg:flex-col lg:justify-center"
    >
      <div className="mx-auto w-full max-w-[var(--container-width)]">
        {/* Заголовок и ссылка: на lg+ ссылка справа на уровне H2 (вторая строка сетки), ниже lg — после описания */}
        <motion.div
          className="mb-8 grid grid-cols-1 gap-x-8 md:mb-10 lg:grid-cols-[minmax(0,1fr)_auto]"
          initial="hidden"
          whileInView="show"
          viewport={{ once: true, amount: 0.3 }}
        >
          <motion.p variants={fadeUpVariants} custom={0} className="mb-3 text-sm uppercase tracking-wide text-accent-deep lg:col-start-1 lg:row-start-1">
            {location.nearbyEyebrow}
          </motion.p>
          <motion.h2
            id="leisure-heading"
            variants={fadeUpVariants}
            custom={0.04}
            className="min-w-0 text-3xl font-semibold md:text-4xl lg:col-start-1 lg:row-start-2 lg:text-5xl"
          >
            {location.nearbyHeading}
          </motion.h2>
          <motion.p variants={fadeUpVariants} custom={0.08} className="mt-3 max-w-xl opacity-70 lg:col-start-1 lg:row-start-3">
            {location.nearbyBody}
          </motion.p>

          {allPlacesHref && (
            <motion.div variants={fadeUpVariants} custom={0.1} className="mt-5 justify-self-start lg:col-start-2 lg:row-start-2 lg:mt-0 lg:self-center lg:justify-self-end">
              <Link
                href={allPlacesHref}
                aria-label={`${location.nearbyLinkLabel}: раздел «Чем заняться»`}
                className="group inline-flex items-center gap-2 border-b border-accent-deep/40 pb-0.5 font-medium text-accent-deep transition hover:border-accent-deep focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-accent"
              >
                {location.nearbyLinkLabel}
                <span aria-hidden className="transition-transform duration-300 group-hover:translate-x-1">
                  →
                </span>
              </Link>
            </motion.div>
          )}
        </motion.div>

        {/* Ниже lg — карусель: полосы по краям экрана (отрицательный margin), прокрутка только внутри неё. На lg+ — сетка
            фиксированной разумной высоты: от 28rem, до 46rem, между ними — экран за вычетом шапки и полей секции */}
        <div
          className={`-mx-6 flex snap-x snap-mandatory gap-4 overflow-x-auto overscroll-x-contain px-6 [scrollbar-width:none] md:-mx-12 md:px-12 [&::-webkit-scrollbar]:hidden
            lg:mx-0 lg:grid lg:gap-5 lg:overflow-visible lg:px-0 lg:h-[clamp(28rem,calc(100dvh-var(--header-height)-20rem),46rem)] ${layout}`}
        >
          {places.slice(0, 3).map((place, index) => (
            <motion.div
              key={place.id}
              className={`snap-start scroll-ml-6 md:scroll-ml-12 lg:scroll-ml-0 lg:min-h-0 ${count === 1 ? "w-full" : "w-[84%] shrink-0 sm:w-[62%] lg:w-auto lg:shrink"} ${
                count === 3 && index === 0 ? "lg:row-span-2" : ""
              }`}
              initial="hidden"
              whileInView="show"
              viewport={{ once: true, amount: 0.15 }}
              variants={fadeUpVariants}
              custom={index * 0.09}
            >
              <LeisureTile place={place} large={count !== 3 || index === 0} onOpen={popup.open} />
            </motion.div>
          ))}
        </div>
      </div>
    </section>
  );
}

function LeisureTile({
  place,
  large,
  onOpen,
}: {
  place: LeisurePlaceView;
  large: boolean;
  onOpen: (place: LeisurePlaceView, opener: HTMLElement) => void;
}) {
  const photo = place.photos[0];
  const fact = place.cardFacts[0];
  const FactIcon = fact ? leisureFactIcons[fact.type] : null;
  const stretched = "block text-left outline-none after:absolute after:inset-0 after:z-10 after:content-['']";
  const titleClass = `${stretched} line-clamp-3 break-words text-balance font-semibold leading-tight ${large ? "text-2xl md:text-3xl lg:text-4xl" : "text-2xl md:text-3xl"}`;

  return (
    <article
      className="group relative aspect-[4/5] w-full overflow-hidden rounded-2xl bg-accent-soft text-white sm:aspect-[4/3] lg:aspect-auto lg:h-full
        has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-accent"
    >
      {photo && (
        <CoverImage
          image={photo}
          sizes={large ? "(min-width: 1024px) 55vw, 84vw" : "(min-width: 1024px) 45vw, 84vw"}
          className="transition-transform duration-500 ease-out group-hover:scale-[1.03] motion-reduce:transition-none"
        />
      )}
      <div aria-hidden className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#1d140d]/90 via-[#1d140d]/55 via-30% to-transparent to-65%" />

      <div className="absolute inset-x-0 bottom-0 flex items-end justify-between gap-4 p-5 md:p-7">
        <div className="min-w-0">
          <p className="mb-2 text-xs uppercase tracking-[0.14em] text-white/85">{place.categoryLabel}</p>
          <h3>
            {place.cardHref ? (
              <Link href={place.cardHref} className={titleClass}>
                {place.title}
              </Link>
            ) : (
              <button type="button" onClick={(event) => onOpen(place, event.currentTarget)} className={`${titleClass} cursor-pointer`}>
                {place.title}
              </button>
            )}
          </h3>
          {fact && FactIcon && (
            <p className="mt-3 flex items-center gap-2 text-sm text-white/90">
              <FactIcon className="h-[18px] w-[18px] shrink-0" />
              <span className="min-w-0 break-words">{fact.value}</span>
            </p>
          )}
        </div>
        <span
          aria-hidden
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-white/70 bg-black/10 text-white transition group-hover:bg-white group-hover:text-[#1d140d]"
        >
          <ArrowRightIcon className="h-4 w-4" />
        </span>
      </div>
    </article>
  );
}
