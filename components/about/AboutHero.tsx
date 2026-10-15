import { Breadcrumbs } from "@/components/layout/Breadcrumbs";
import { CoverImage } from "@/components/layout/CoverImage";
import { bindShortWords } from "@/components/landing/typography";
import type { AboutPageSection } from "@/types";

type Props = AboutPageSection["hero"] & { crumbLabel: string };

const NBSP = "\u00A0";

/**
 * Тире в заголовке не должно начинать строку: неразрывный пробел ставится ПЕРЕД ним, и тире остаётся
 * при слове слева («спокойствие —»). Правило только для этого заголовка; общий bindShortWords
 * (components/landing/typography.ts) связывает только служебные слова и тире не знает.
 */
function keepDashWithPrevious(text: string): string {
  return text.replace(/ ([—–]) /g, `${NBSP}$1 `);
}

/**
 * Первый экран /about — одна цельная секция 50/50. С lg слева половина с крошками, label, H1 и вступлением (в
 * общем контейнере сайта, поэтому левый край текста совпадает с остальными секциями), справа фото заполняет
 * ВСЮ правую половину секции от края до края: без карточки, рамки, отступов и своего скругления, вплотную к
 * шапке, правому краю экрана и низу секции. Текстовая колонка — ровно левая половина контейнера, а контейнер
 * центрирован, поэтому она кончается там, где начинается фото, на любой ширине и не заходит на него.
 * Высота задана минимальной высотой текстовой колонки (23rem), фото растягивается на неё. Кнопок и CTA нет.
 *
 * Меньше lg — одной колонкой в порядке чтения: крошки, label, H1, вступление, затем фото на всю ширину экрана
 * (так же без скругления); текст на фото не накладывается. Граница текстовой половины и фото смягчена градиентом цвета
 * фона (слева на lg+, сверху ниже lg) и едва заметным снижением насыщенности только у этого фото. Фото — LCP страницы: грузится сразу и без анимации,
 * кадрируется object-cover с точкой интереса из `focal` (вывеска отеля справа).
 */
export function AboutHero({ eyebrow, heading, intro, image, crumbLabel }: Props) {
  return (
    <section aria-labelledby="about-hero-heading" className="relative">
      <div className="px-6 pb-6 pt-8 md:px-12 md:pb-8 md:pt-10 lg:pb-0">
        <div className="max-w-[var(--container-width)] mx-auto">
          <div className="flex flex-col lg:min-h-[23rem] lg:w-1/2 lg:pb-12 lg:pr-10 xl:pr-14">
            <Breadcrumbs items={[{ label: "Главная", href: "/" }, { label: crumbLabel }]} />
            <div className="mt-6 md:mt-8 lg:my-auto lg:pt-6">
              <p className="mb-3 text-sm uppercase tracking-wide text-accent-deep">{eyebrow}</p>
              <h1
                id="about-hero-heading"
                className="text-4xl font-semibold leading-[1.1] text-balance break-words md:text-5xl"
              >
                {keepDashWithPrevious(bindShortWords(heading))}
              </h1>
              <p className="mt-4 max-w-[34rem] text-base leading-relaxed opacity-75 md:mt-5 md:text-lg">{intro}</p>
            </div>
          </div>
        </div>
      </div>
      <div className="relative aspect-[3/2] md:aspect-[2/1] lg:absolute lg:inset-y-0 lg:right-0 lg:aspect-auto lg:w-1/2">
        {/* Фильтр — только на фото Hero (className уходит на его обёртку): чуть меньше насыщенности и контраста,
            детали и естественные цвета сохраняются. Градиент ниже — соседний слой, под фильтр не попадает. */}
        <CoverImage image={image} eager sizes="(min-width: 1024px) 50vw, 100vw" className="saturate-[0.92] contrast-[0.97]" />
        {/* Мягкий переход от фона страницы к фото. lg+: у левого края, фон слева → прозрачный справа, на ~26% ширины
            фото. Ниже lg фото под текстом — тот же переход по вертикали у верхнего края (~18% высоты). Цвет — реальный
            фон сайта (--background), без чёрного затемнения; слой декоративный и клики не перехватывает. */}
        <div
          aria-hidden
          className="pointer-events-none absolute inset-x-0 top-0 h-[18%]
            bg-[linear-gradient(to_bottom,var(--background)_0%,color-mix(in_srgb,var(--background)_55%,transparent)_40%,transparent_100%)]
            lg:inset-y-0 lg:right-auto lg:left-0 lg:h-auto lg:w-[26%]
            lg:bg-[linear-gradient(to_right,var(--background)_0%,color-mix(in_srgb,var(--background)_55%,transparent)_40%,transparent_100%)]"
        />
      </div>
    </section>
  );
}
