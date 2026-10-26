"use client";

import { siteConfig } from "@/config/site.config";
import { useBooking } from "@/components/booking/BookingProvider";
import { withStay } from "@/components/booking/stayParams";
import { trustIcons } from "@/components/rooms-catalog/CatalogIcons";
import { Breadcrumbs } from "@/components/layout/Breadcrumbs";
import { PageHero } from "@/components/layout/PageHero";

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

/**
 * Пункты доверия — компактные стеклянные бейджи (поверхность плашек Hero главной), каждый шириной по своему содержимому. До md —
 * вертикальный список слева, с md до lg — ряд с переносом под текстом, с lg — вертикальный список справа под крошками, по правому краю.
 */
function RoomsHeroFacts() {
  const { roomsPage } = siteConfig;

  return (
    <ul className="flex flex-col items-start gap-2 md:flex-row md:flex-wrap md:gap-3 lg:flex-col lg:items-end lg:gap-2.5">
      {roomsPage.trustItems.map((item) => {
        const Icon = trustIcons[item.icon];
        return (
          <li key={item.title} className="page-hero-glass flex w-fit max-w-full items-center gap-3 rounded-2xl px-3.5 py-2.5">
            <Icon className="h-5 w-5 shrink-0 text-white" />
            <span className="min-w-0 text-[0.9375rem] font-semibold leading-snug">{item.title}</span>
          </li>
        );
      })}
    </ul>
  );
}
