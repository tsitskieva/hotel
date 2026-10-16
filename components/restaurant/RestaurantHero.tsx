import { Breadcrumbs } from "@/components/layout/Breadcrumbs";
import { CoverImage } from "@/components/layout/CoverImage";
import { bindShortWords } from "@/components/landing/typography";
import { MenuAnchorButton } from "@/components/restaurant/MenuAnchorButton";
import { RestaurantCtaButton } from "@/components/restaurant/RestaurantCtaButton";
import { RestaurantIcon } from "@/components/restaurant/RestaurantIcons";
import { RESTAURANT_MENU_ANCHOR, type RestaurantView } from "@/lib/restaurantPage";

/**
 * Первый экран /restaurant — одна цельная секция: слева текст (около 42%), справа фото около 58% от края до края секции, без
 * карточки, рамки, тени и скругления (тот же приём, что на /about, только пропорция 42 / 58). Высота умеренная: её задаёт
 * текстовая колонка (минимум 26rem), фото растягивается на неё. Мягкий градиент цвета фона у левого края фото смягчает границу.
 * Нет фото — текст занимает всю ширину, заглушки-плашки нет.
 *
 * Порядок информации: H1 → описание → часы ресторана → кнопки. Часы — ОДИН статичный факт: значок часов и текст поля «Часы работы
 * ресторана» как есть (ничего не раскрывается, не интерпретируется и не дополняется подписями); поле пустое — факта и отступа под
 * него нет. Длинная строка переносится естественно (без обрезки, без уменьшения шрифта, без горизонтального переполнения).
 *
 * Меньше lg — одной колонкой в порядке чтения: крошки, надзаголовок, заголовок, описание, часы, затем фото на всю ширину экрана и
 * кнопки; текст на фото не накладывается. На lg+ кнопки стоят в текстовой колонке под часами, на меньших ширинах — под фото (две копии
 * разметки, лишняя скрыта классом и из дерева доступности). Фото — LCP страницы: грузится сразу и без анимации. Кнопки:
 * «Посмотреть меню» — только когда есть хотя бы один PDF; «Забронировать стол» — только когда есть подходящий канал связи.
 */
export function RestaurantHero({ hero, crumbLabel }: { hero: RestaurantView["hero"]; crumbLabel: string }) {
  const { image } = hero;
  const buttons = (className: string) =>
    hero.menuButtonLabel || hero.cta ? (
      <div className={className}>
        {hero.menuButtonLabel && <MenuAnchorButton targetId={RESTAURANT_MENU_ANCHOR} label={hero.menuButtonLabel} />}
        {hero.cta && <RestaurantCtaButton button={hero.cta} />}
      </div>
    ) : null;

  return (
    <section aria-labelledby="restaurant-hero-heading" className="relative">
      <div className="px-6 pb-6 pt-8 md:px-12 md:pb-8 md:pt-10 lg:pb-0">
        <div className="mx-auto max-w-[var(--container-width)]">
          <div className={`flex flex-col lg:min-h-[26rem] lg:pb-12 ${image ? "lg:w-[42%] lg:pr-10 xl:pr-14" : ""}`}>
            <Breadcrumbs items={[{ label: "Главная", href: "/" }, { label: crumbLabel }]} />
            <div className="mt-6 md:mt-8 lg:my-auto lg:pt-6">
              <p className="mb-3 text-sm uppercase tracking-wide text-accent-deep">{hero.eyebrow}</p>
              <h1 id="restaurant-hero-heading" className="text-4xl font-semibold leading-[1.1] text-balance break-words md:text-5xl">
                {bindShortWords(hero.heading)}
              </h1>
              <p className="mt-4 max-w-[34rem] text-base leading-relaxed opacity-75 md:mt-5 md:text-lg">{hero.intro}</p>

              {hero.hours && (
                <p className="mt-6 flex items-start gap-3 md:mt-7">
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-accent-soft text-accent-deep">
                    <RestaurantIcon name="clock" className="h-5 w-5" />
                  </span>
                  <span className="min-w-0 self-center text-[0.95rem] font-medium leading-snug [overflow-wrap:anywhere]">{hero.hours}</span>
                </p>
              )}

              {buttons("mt-7 hidden flex-wrap items-center gap-3 lg:flex")}
            </div>
          </div>
        </div>
      </div>

      {image && (
        <div className="relative aspect-[3/2] md:aspect-[2/1] lg:absolute lg:inset-y-0 lg:right-0 lg:aspect-auto lg:w-[58%]">
          {/* Фильтр — только на фото Hero: чуть меньше насыщенности и контраста. Градиент ниже — соседний слой, под фильтр не попадает */}
          <CoverImage image={image} eager sizes="(min-width: 1024px) 58vw, 100vw" className="saturate-[0.94] contrast-[0.98]" />
          <div
            aria-hidden
            className="pointer-events-none absolute inset-x-0 top-0 h-[18%]
              bg-[linear-gradient(to_bottom,var(--background)_0%,color-mix(in_srgb,var(--background)_55%,transparent)_40%,transparent_100%)]
              lg:inset-y-0 lg:right-auto lg:left-0 lg:h-auto lg:w-[22%]
              lg:bg-[linear-gradient(to_right,var(--background)_0%,color-mix(in_srgb,var(--background)_55%,transparent)_40%,transparent_100%)]"
          />
        </div>
      )}

      {buttons("flex flex-wrap items-center gap-3 px-6 pt-6 md:px-12 lg:hidden")}
    </section>
  );
}
