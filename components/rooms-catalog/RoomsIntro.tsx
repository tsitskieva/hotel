"use client";

import { siteConfig } from "@/config/site.config";
import { useBooking } from "@/components/booking/BookingProvider";
import { withStay } from "@/components/booking/stayParams";
import { trustIcons } from "@/components/rooms-catalog/CatalogIcons";
import { Breadcrumbs } from "@/components/layout/Breadcrumbs";
import { PageHero } from "@/components/layout/PageHero";
import { PageHeroBadges } from "@/components/layout/PageHeroBadges";

/**
 * Первый экран каталога — компактная плашка PageHero: ниже идут форма дат и крупные фотографии номеров, и высокий блок
 * сверху только отодвигал бы их. Крошки несут выбранные даты и гостей (withStay), как раньше. Пункты доверия — стеклянные
 * карточки внутри фото; каждый факт выводится один раз.
 */
export function RoomsIntro() {
  const { checkIn, checkOut, party } = useBooking();
  const { roomsPage } = siteConfig;

  const homeHref = withStay("/", { checkIn, checkOut, party });

  return (
    <PageHero
      breadcrumbs={
        <Breadcrumbs tone="onPhoto" separator="slash" items={[{ label: "Главная", href: homeHref }, { label: "Номера" }]} />
      }
      eyebrow={roomsPage.eyebrow}
      heading={roomsPage.heading}
      caption={roomsPage.intro}
      image={roomsPage.image}
      aside={<RoomsHeroFacts />}
    />
  );
}

/** Пункты доверия — стеклянные бейджи внутри фото (общий PageHeroBadges), каждый факт выводится один раз */
function RoomsHeroFacts() {
  const { roomsPage } = siteConfig;

  return (
    <PageHeroBadges
      items={roomsPage.trustItems.map((item) => {
        const Icon = trustIcons[item.icon];
        return { key: item.title, icon: <Icon aria-hidden />, title: item.title };
      })}
    />
  );
}
