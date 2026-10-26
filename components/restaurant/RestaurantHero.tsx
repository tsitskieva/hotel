import { Breadcrumbs } from "@/components/layout/Breadcrumbs";
import { PageHero } from "@/components/layout/PageHero";
import { PageHeroBadges } from "@/components/layout/PageHeroBadges";
import { MenuAnchorButton } from "@/components/restaurant/MenuAnchorButton";
import { RestaurantCtaButton } from "@/components/restaurant/RestaurantCtaButton";
import { RestaurantIcon } from "@/components/restaurant/RestaurantIcons";
import { RESTAURANT_MENU_ANCHOR, type RestaurantView } from "@/lib/restaurantPage";

/** Фокус кнопок на фото — белый: терракотовый контур на тёмном затемнении почти не виден */
const ON_PHOTO_FOCUS = "focus-visible:outline-white";

/** Вторичная кнопка на фото: светлая рамка, белый текст, лёгкое стекло поверх затемнения */
const ON_PHOTO_SECONDARY = `border-white/60 bg-white/10 text-white backdrop-blur-md hover:bg-white/20 ${ON_PHOTO_FOCUS}`;

/**
 * Первый экран /restaurant — общий PageHero вторичных страниц (как /rooms и /services): фото в рамке шапки, белый текст поверх
 * затемнения. Слева надзаголовок, H1, описание и кнопки (слот `actions`), справа сверху крошки «Главная / Ресторан», под ними
 * стеклянный бейдж с текстом часов работы. Нет фото — тёплая заливка PageHero, заглушки нет.
 *
 * Часы — ОДИН статичный факт: значок часов и текст поля «Часы работы ресторана» как есть (не раскрывается, не интерпретируется,
 * подписей не добавляется); поле пустое — бейджа и отступа под него нет. Кнопки: «Посмотреть меню» — только когда есть хотя бы
 * один PDF; «Забронировать стол» — только когда есть подходящий канал связи (оба условия считает lib/restaurantPage.ts). Нет
 * ни одной — блока кнопок нет. Порядок чтения и на телефоне: крошки, надзаголовок, H1, описание, кнопки, часы.
 */
export function RestaurantHero({ hero, crumbLabel }: { hero: RestaurantView["hero"]; crumbLabel: string }) {
  const hasActions = Boolean(hero.menuButtonLabel || hero.cta);

  return (
    <PageHero
      breadcrumbs={<Breadcrumbs tone="onPhoto" separator="slash" items={[{ label: "Главная", href: "/" }, { label: crumbLabel }]} />}
      eyebrow={hero.eyebrow}
      heading={hero.heading}
      caption={hero.intro}
      image={hero.image ?? undefined}
      actions={
        hasActions ? (
          <>
            {hero.menuButtonLabel && <MenuAnchorButton targetId={RESTAURANT_MENU_ANCHOR} label={hero.menuButtonLabel} className={ON_PHOTO_FOCUS} />}
            {hero.cta && <RestaurantCtaButton button={hero.cta} className={ON_PHOTO_SECONDARY} />}
          </>
        ) : undefined
      }
      aside={hero.hours ? <PageHeroBadges items={[{ key: "hours", icon: <RestaurantIcon name="clock" className="h-5 w-5" />, title: hero.hours }]} /> : undefined}
      dense
      headingId="restaurant-hero-heading"
    />
  );
}
