import { Breadcrumbs } from "@/components/layout/Breadcrumbs";
import { PageHero } from "@/components/layout/PageHero";
import type { ImageAsset } from "@/types";

/**
 * Первый экран /contacts — общий PageHero вторичных страниц (как /about и /guests): фото в рамке шапки, белый текст поверх
 * затемнения. Слева надзаголовок в стеклянной плашке, H1 и вступление; справа сверху крошки «Главная / Контакты», остальная часть
 * фото открыта. Контактных карточек, кнопок и бейджей внутри плашки нет: основные контакты страница ставит отдельным блоком под
 * ней (ContactsMainCards), без наложения на фото. Высота — базовый минимум PageHero, длинный текст растит плашку; нет фото —
 * тёплая заливка PageHero. Порядок чтения и на телефоне: крошки, надзаголовок, H1, вступление.
 */
export function ContactsHero({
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
      headingId="contacts-heading"
    />
  );
}
