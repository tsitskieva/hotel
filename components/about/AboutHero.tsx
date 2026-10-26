import { Breadcrumbs } from "@/components/layout/Breadcrumbs";
import { PageHero } from "@/components/layout/PageHero";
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
 * Первый экран /about — общий PageHero вторичных страниц (как /rooms, /services, /restaurant и /things-to-do): фото в рамке
 * шапки, белый текст поверх затемнения. Слева надзаголовок в стеклянной плашке, H1 и вступление; справа сверху крошки
 * «Главная / Об отеле» (слэш), остальная часть фото открыта. Кнопок, бейджей и фактов нет: ниже начинается «О Панораме».
 * Высота — базовый минимум PageHero, длинный текст растит плашку. Порядок чтения и на телефоне: крошки, надзаголовок, H1,
 * вступление. Фото — LCP страницы (PageHero грузит его сразу и без анимации); точка интереса — `focal` из данных.
 */
export function AboutHero({ eyebrow, heading, intro, image, crumbLabel }: Props) {
  return (
    <PageHero
      breadcrumbs={<Breadcrumbs tone="onPhoto" separator="slash" items={[{ label: "Главная", href: "/" }, { label: crumbLabel }]} />}
      eyebrow={eyebrow}
      heading={keepDashWithPrevious(bindShortWords(heading))}
      caption={intro}
      image={image}
      dense
      headingId="about-hero-heading"
    />
  );
}
