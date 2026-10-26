import { Breadcrumbs } from "@/components/layout/Breadcrumbs";
import { PageHero } from "@/components/layout/PageHero";
import type { ImageAsset } from "@/types";

/**
 * Первый экран страницы «Гостям» — общий PageHero вторичных страниц (как /about и /things-to-do): фото в рамке шапки, белый
 * текст поверх затемнения. Слева надзаголовок в стеклянной плашке, H1 и вступление; справа сверху крошки «Главная / Гостям»,
 * остальная часть фото открыта. Кнопок, бейджей и фактов нет: якорная навигация и карточки начинаются под плашкой отдельными
 * блоками. Высота — базовый минимум PageHero, длинный текст растит плашку; нет фото — тёплая заливка PageHero. Порядок
 * чтения и на телефоне: крошки, надзаголовок, H1, вступление.
 */
export function GuestsHero({
  eyebrow,
  heading,
  intro,
  image,
  crumbLabel,
}: {
  eyebrow?: string;
  heading: string;
  intro: string;
  image?: ImageAsset;
  crumbLabel: string;
}) {
  return (
    <PageHero
      breadcrumbs={<Breadcrumbs tone="onPhoto" separator="slash" items={[{ label: "Главная", href: "/" }, { label: crumbLabel }]} />}
      eyebrow={eyebrow}
      heading={heading}
      caption={intro}
      image={image}
      dense
      headingId="guests-heading"
    />
  );
}
