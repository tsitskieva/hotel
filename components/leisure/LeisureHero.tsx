import { Breadcrumbs } from "@/components/layout/Breadcrumbs";
import { PageHero } from "@/components/layout/PageHero";
import type { LeisurePageTexts } from "@/types/leisure";

/**
 * Первый экран «Чем заняться» — общий PageHero вторичных страниц (как /rooms, /services и /restaurant): фото в рамке шапки, белый
 * текст поверх затемнения. Слева надзаголовок в стеклянной плашке, H1 и вступление; справа сверху крошки «Главная / Чем заняться»,
 * остальная часть фото открыта. Кнопок, бейджей и виджета бронирования нет: каталог начинается сразу под плашкой. Высота — базовый
 * минимум PageHero, длинный текст растит плашку. Нет фото — тёплая заливка PageHero.
 */
export function LeisureHero({ hero, crumbLabel }: { hero: LeisurePageTexts["hero"]; crumbLabel: string }) {
  return (
    <PageHero
      breadcrumbs={<Breadcrumbs tone="onPhoto" separator="slash" items={[{ label: "Главная", href: "/" }, { label: crumbLabel }]} />}
      eyebrow={hero.eyebrow}
      heading={hero.heading}
      caption={hero.intro}
      image={hero.image}
      headingId="leisure-hero-heading"
    />
  );
}
