import type { ReactNode } from "react";
import { CoverImage } from "@/components/layout/CoverImage";
import type { ImageAsset } from "@/types";

interface Props {
  /** Хлебные крошки готовит страница (ссылки могут нести даты): `<Breadcrumbs tone="onPhoto" … />` */
  breadcrumbs: ReactNode;
  heading: string;
  /** Нет текста — нет надзаголовка: страница ничего не придумывает */
  eyebrow?: string;
  caption?: string;
  /**
   * Необязательные кнопки под подписью, внутри левой колонки (в порядке чтения — сразу после текста, до aside). Нет `actions` —
   * разметка и отступы страницы прежние. Кнопки на фото страница стилизует сама: светлая рамка и белый текст, видимый фокус.
   */
  actions?: ReactNode;
  /** Нет фото — тёплая заливка с тем же затемнением */
  image?: ImageAsset;
  /**
   * Необязательный блок под крошками справа (стеклянные карточки): со смежной стороны текста, поэтому в порядке чтения идёт
   * после текста. Ниже lg — под текстом внутри плашки.
   */
  aside?: ReactNode;
  /** Плотнее затемнение на телефоне — для светлых фото; на планшете и desktop не меняет ничего */
  dense?: boolean;
  /** id заголовка для aria-labelledby; меняется, только если на странице два таких блока */
  headingId?: string;
}

/**
 * Компактный первый экран вторичных страниц: фото в рамке шапки (.site-frame), белый текст поверх затемнения. Левый край текста —
 * --frame-inner, как у логотипа шапки. Высота задаётся содержимым и мягким минимумом (globals.css, `.page-hero`): длинный текст
 * растит плашку, фото остаётся фоном (cover, focal из данных). Форма, каталог и прочее содержимое страницы — после плашки.
 *
 * Раскладка без абсолютных координат: порядок разметки — крошки, текст, aside. Ниже lg всё одной колонкой в этом порядке; с lg
 * сетка из двух колонок — слева текст (надзаголовок в стеклянной плашке, H1, подпись, не шире 40rem), справа сверху крошки и под
 * ними aside; колонка справа не сжимается, текст слева занимает остаток, поэтому подпись не заходит под карточки.
 *
 * Фото — LCP страницы: грузится сразу и без анимации появления. Затемнение `.page-hero-shade` не зависит от снимка, который
 * подставит отель: контраст текста обеспечивает оно.
 */
export function PageHero({ breadcrumbs, heading, eyebrow, caption, actions, image, aside, dense = false, headingId = "page-hero-heading" }: Props) {
  return (
    <section aria-labelledby={headingId} className="site-frame">
      <div className="page-hero relative isolate flex flex-col overflow-hidden rounded-[var(--photo-radius)] bg-surface-warm text-white">
        {image && <CoverImage image={image} eager sizes="(min-width: 1440px) 1392px, 100vw" className="bg-surface-warm!" />}
        <div aria-hidden className={`page-hero-shade absolute inset-0${dense ? " page-hero-shade-dense" : ""}`} />
        <div className="relative flex flex-1 flex-col gap-6 px-[var(--frame-inner)] py-6 md:py-8 lg:grid lg:grid-cols-[minmax(0,1fr)_auto] lg:grid-rows-[auto_1fr] lg:gap-x-10 lg:gap-y-5">
          <div className="lg:col-start-2 lg:row-start-1 lg:justify-self-end">{breadcrumbs}</div>
          <div className="max-w-[40rem] lg:col-start-1 lg:row-start-1 lg:row-span-2 lg:self-end">
            {eyebrow && (
              <p className="hero-glass-chip mb-4 inline-flex rounded-full px-4 py-1.5 text-xs uppercase tracking-[0.16em] md:text-sm">
                {eyebrow}
              </p>
            )}
            <h1
              id={headingId}
              className="text-[clamp(1.75rem,1.2rem+2.2vw,3rem)] font-semibold leading-[1.1] text-pretty break-words md:text-balance"
            >
              {heading}
            </h1>
            {caption && <p className="mt-3 text-pretty text-base leading-relaxed text-white/90 md:mt-4 md:text-lg">{caption}</p>}
            {actions && <div className="mt-5 flex flex-col items-stretch gap-3 sm:flex-row sm:flex-wrap sm:items-center md:mt-6">{actions}</div>}
          </div>
          {aside && <div className="lg:col-start-2 lg:row-start-2 lg:w-[19rem] xl:w-[21rem]">{aside}</div>}
        </div>
      </div>
    </section>
  );
}
