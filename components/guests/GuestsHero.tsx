import { CoverImage } from "@/components/layout/CoverImage";
import type { ImageAsset } from "@/types";

/**
 * Первый экран страницы «Гостям»: H1 и вступление поверх фото (с md), фото затухает к тексту светлым
 * градиентом цвета фона — контраст текста не зависит от снимка, который подставит отель. Высота с md —
 * около 250 px (компактный первый экран). На узком экране компактный вертикальный поток: текст, под ним фото
 * невысокой полосой; ничего не обрезается. Без фото текст занимает контейнер, без пустой полосы.
 * Фото первого экрана — LCP: грузится сразу и без анимации появления.
 */
export function GuestsHero({ heading, intro, image }: { heading: string; intro: string; image?: ImageAsset }) {
  return (
    <section
      aria-labelledby="guests-heading"
      className="relative mt-4 flex flex-col gap-4 overflow-hidden rounded-3xl md:mt-6 md:min-h-[15.5rem] md:justify-center md:gap-0"
    >
      <div className="relative z-10 max-w-[34rem] md:px-12 md:py-9 lg:max-w-[40rem]">
        <h1 id="guests-heading" className="text-3xl font-semibold leading-[1.1] text-balance break-words md:text-5xl">
          {heading}
        </h1>
        <p className="mt-3 max-w-[34rem] text-base leading-relaxed text-foreground/80 md:mt-4 md:text-lg">{intro}</p>
      </div>
      {image && (
        <div className="relative aspect-[2/1] overflow-hidden rounded-2xl md:absolute md:inset-0 md:z-0 md:aspect-auto md:rounded-none">
          <CoverImage image={image} eager sizes="(min-width: 1280px) 1280px, 100vw" />
          <div
            aria-hidden
            className="absolute inset-0 hidden md:block bg-gradient-to-r from-background from-35% via-background/85 via-55% to-transparent"
          />
        </div>
      )}
    </section>
  );
}
