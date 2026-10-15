import { CoverImage } from "@/components/layout/CoverImage";
import { Button } from "@/components/ui/Button";
import { Reveal } from "@/components/about/Reveal";
import { SECTION_GAP_WIDE } from "@/components/about/spacing";
import type { AboutExtraView } from "@/lib/aboutPage";

/**
 * «Больше, чем проживание»: две карточки рядом (с md). Карточка — очень светлая подложка, чуть отличающаяся от
 * фона страницы, тонкая граница и небольшое скругление. С xl фото слева на ~45% ширины заполняет всю левую часть
 * без внутренних отступов, справа (~55%) — заголовок, короткое описание и кнопка; ниже xl и на мобильном фото
 * над текстом (горизонтальная композиция при ширине карточки меньше ~570 px становится тесной).
 *
 * Кнопка — единственная ссылка карточки (вложенных ссылок нет, вся карточка не кликабельна). Адрес приходит уже
 * разрешённым из системного определения раздела (`siteConfig.sections`); страницы ресторана и «Чем заняться» пока
 * не реализованы, до их появления переход даёт 404 — так решил владелец. Нет ссылки (раздел выключен студией) —
 * карточка без кнопки.
 */
export function AboutExtras({ heading, items }: { heading: string; items: AboutExtraView[] }) {
  const single = items.length === 1;
  return (
    <section aria-labelledby="about-extras-heading" className={`px-6 md:px-12 ${SECTION_GAP_WIDE}`}>
      <div className="max-w-[var(--container-width)] mx-auto">
        <h2 id="about-extras-heading" className="text-3xl md:text-4xl font-semibold mb-4 md:mb-6">
          {heading}
        </h2>
        <ul className={`grid grid-cols-1 gap-5 md:gap-6 ${single ? "max-w-3xl" : "md:grid-cols-2"}`}>
          {items.map((item, index) => (
            <li key={item.title} className="min-w-0">
              <Reveal delay={index * 0.08} className="h-full">
                <article className="flex h-full flex-col overflow-hidden rounded-xl border border-foreground/10 bg-card/60 xl:min-h-[15rem] xl:flex-row">
                  {item.image && (
                    <div className="relative aspect-[3/2] shrink-0 xl:aspect-auto xl:w-[45%]">
                      <CoverImage image={item.image} sizes="(min-width: 1280px) 262px, (min-width: 768px) 46vw, 100vw" />
                    </div>
                  )}
                  <div className="flex flex-1 flex-col justify-center gap-2 p-5 md:p-6 xl:p-7">
                    <h3 className="text-2xl font-semibold leading-tight">{item.title}</h3>
                    <p className="leading-relaxed opacity-75">{item.teaser}</p>
                    {item.link && (
                      <Button href={item.link.href} variant="outline" size="sm" className="group mt-2 gap-2 self-start">
                        {item.link.label}
                        <span aria-hidden className="transition-transform duration-300 group-hover:translate-x-1">
                          →
                        </span>
                      </Button>
                    )}
                  </div>
                </article>
              </Reveal>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
