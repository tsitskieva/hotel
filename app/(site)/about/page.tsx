import type { Metadata } from "next";
import { siteConfig } from "@/config/site.config";
import { Footer } from "@/components/landing/Footer";
import { AboutExtras } from "@/components/about/AboutExtras";
import { AboutFacts } from "@/components/about/AboutFacts";
import { AboutGallery } from "@/components/about/AboutGallery";
import { AboutHero } from "@/components/about/AboutHero";
import { AboutIntro } from "@/components/about/AboutIntro";
import { AboutLocation } from "@/components/about/AboutLocation";
import { AboutRooms } from "@/components/about/AboutRooms";
import { AboutRoomsCta } from "@/components/about/AboutRoomsCta";
import { AboutSocialProof } from "@/components/about/AboutSocialProof";
import { buildAboutView } from "@/lib/aboutPage";
import { hotelMapUrl } from "@/lib/hotelContactLinks";
import { getHotelContacts } from "@/lib/hotelContacts";
import { getRestaurantSummary } from "@/lib/restaurant";
import { getYandexTilesApiKey } from "@/lib/mapTiles";
import { hasReviews } from "@/lib/reviews";
import { isSectionPageAvailable } from "@/lib/sitePages";
import { getAvailableSections } from "@/lib/siteSections";

const page = siteConfig.aboutPage;

// Контакты и точка отеля меняются в админке, ключ тайлов читается на каждый запрос (lib/mapTiles.ts)
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: `${page.meta.title} — ${siteConfig.business.name}`,
  description: page.meta.description,
};

/**
 * «Об отеле» — фиксированная имиджевая страница со студийным содержимым (siteConfig.aboutPage),
 * без админки и настроек раскладки: характер отеля, атмосфера, расположение, затем переход к
 * номерам. Порядок секций фиксирован; что показывать внутри них, решает lib/aboutPage.ts —
 * пустая секция не оставляет ни заголовка, ни отступа. Вертикальный отступ у каждой секции только
 * сверху (плотнее, чем на других страницах), нижний держит обёртка, поэтому пропуск секции соседей не раздвигает.
 */
export default function AboutPage() {
  const contacts = getHotelContacts();
  const { location, reviewsShowcase, about, business } = siteConfig;
  const view = buildAboutView({
    page,
    aboutFacts: about.facts,
    distances: location.distances,
    reviews: reviewsShowcase,
    contacts,
    sections: getAvailableSections(),
    hasReviewsSection: hasReviews(),
    mapUrl: hotelMapUrl(contacts),
    contactsPageAvailable: isSectionPageAvailable("contacts"),
    // Карточка ресторана читает те же слова и фото, что страница ресторана; раздел выключен — карточки нет
    restaurant: getRestaurantSummary(),
    tilesApiKey: getYandexTilesApiKey(),
    mapZoom: location.mapZoom,
  });

  return (
    <>
      <main className="pb-12 md:pb-16">
        <AboutHero {...page.hero} crumbLabel={page.meta.title} />
        {view.intro && <AboutIntro view={view.intro} />}
        {view.facts.length > 0 && <AboutFacts facts={view.facts} />}
        {view.rooms && <AboutRooms view={view.rooms} />}
        {view.gallery && (
          <AboutGallery heading={page.gallery.heading} allLabel={page.gallery.allLabel} view={view.gallery} />
        )}
        {view.extras.length > 0 && <AboutExtras heading={page.extras.heading} items={view.extras} />}
        {view.location && (
          <AboutLocation
            heading={page.location.heading}
            view={view.location}
            hotelName={business.name}
            markerLabel={business.shortName}
            routeLabel={location.routeButtonLabel}
          />
        )}
        {view.socialProof && (
          <AboutSocialProof
            heading={page.socialProof.heading}
            ctaLabel={page.socialProof.ctaLabel}
            view={view.socialProof}
            highlightsLabel={reviewsShowcase.highlightsLabel}
          />
        )}
        <AboutRoomsCta {...page.roomsCta} />
      </main>
      <Footer />
    </>
  );
}
