import { Breadcrumbs } from "@/components/layout/Breadcrumbs";
import { CoverImage } from "@/components/layout/CoverImage";
import { bindShortWords } from "@/components/landing/typography";
import type { LeisurePageTexts } from "@/types/leisure";

/**
 * Первый экран «Чем заняться» — компактная секция 50/50 той же композиции, что у /about (AboutHero), но
 * ниже: текст слева (крошки, label, H1, вступление), фото справа от края до края, без карточки и рамки;
 * граница смягчена градиентом цвета фона. Высота — минимум 16 rem на lg и широкая полоса фото ниже lg: это
 * вход в каталог, а не презентационный экран, каталог начинается сразу под ним. Кнопок и виджета бронирования нет.
 * Фото — LCP страницы: грузится сразу и без анимации.
 */
export function LeisureHero({ hero, crumbLabel }: { hero: LeisurePageTexts["hero"]; crumbLabel: string }) {
  return (
    <section aria-labelledby="leisure-hero-heading" className="relative">
      <div className="px-6 pb-5 pt-8 md:px-12 md:pb-6 md:pt-10 lg:pb-0">
        <div className="mx-auto max-w-[var(--container-width)]">
          <div className="flex flex-col lg:min-h-[16rem] lg:w-1/2 lg:pb-8 lg:pr-10 xl:pr-14">
            <Breadcrumbs items={[{ label: "Главная", href: "/" }, { label: crumbLabel }]} />
            <div className="mt-6 md:mt-7 lg:my-auto lg:pt-4">
              <p className="mb-2 text-sm uppercase tracking-wide text-accent-deep">{hero.eyebrow}</p>
              <h1 id="leisure-hero-heading" className="text-4xl font-semibold leading-[1.1] text-balance break-words md:text-5xl">
                {bindShortWords(hero.heading)}
              </h1>
              <p className="mt-3 max-w-[34rem] text-base leading-relaxed opacity-75 md:mt-4">{hero.intro}</p>
            </div>
          </div>
        </div>
      </div>
      <div className="relative aspect-[3/1] sm:aspect-[7/2] lg:absolute lg:inset-y-0 lg:right-0 lg:aspect-auto lg:w-1/2">
        <CoverImage image={hero.image} eager sizes="(min-width: 1024px) 50vw, 100vw" className="saturate-[0.92] contrast-[0.97]" />
        {/* Мягкий переход от фона страницы к фото: слева на lg+, сверху ниже lg. Цвет — реальный фон сайта */}
        <div
          aria-hidden
          className="pointer-events-none absolute inset-x-0 top-0 h-[28%]
            bg-[linear-gradient(to_bottom,var(--background)_0%,color-mix(in_srgb,var(--background)_55%,transparent)_40%,transparent_100%)]
            lg:inset-y-0 lg:right-auto lg:left-0 lg:h-auto lg:w-[26%]
            lg:bg-[linear-gradient(to_right,var(--background)_0%,color-mix(in_srgb,var(--background)_55%,transparent)_40%,transparent_100%)]"
        />
      </div>
    </section>
  );
}
