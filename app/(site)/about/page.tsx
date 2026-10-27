import type { Metadata } from "next";
import { siteConfig } from "@/config/site.config";
import { Footer } from "@/components/landing/Footer";
import { AboutExtras } from "@/components/about/AboutExtras";
import { AboutFacts } from "@/components/about/AboutFacts";
import { AboutGallery } from "@/components/about/AboutGallery";
import { AboutHero } from "@/components/about/AboutHero";
import { AboutIntro } from "@/components/about/AboutIntro";
import { Location } from "@/components/landing/Location";
import { SECTION_GAP, SECTION_GAP_WIDE } from "@/components/about/spacing";
import { AboutRooms } from "@/components/about/AboutRooms";
import { CompactBooking } from "@/components/booking/CompactBooking";
import { HotelContactBlock } from "@/components/layout/ContactBlock";
import { AboutSocialProof } from "@/components/about/AboutSocialProof";
import { LOCATION_ANCHOR, buildAboutView } from "@/lib/aboutPage";
import { getRestaurantSummary } from "@/lib/restaurant";
import { getYandexTilesApiKey } from "@/lib/mapTiles";
import { hasReviews } from "@/lib/reviews";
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
 * без админки и настроек раскладки: характер отеля, атмосфера, расположение, рейтинг, затем
 * блок связи и компактный выбор дат (он же ведёт к номерам). Порядок секций фиксирован; что показывать внутри них, решает lib/aboutPage.ts —
 * пустая секция не оставляет ни заголовка, ни отступа. Вертикальный отступ у каждой секции только
 * сверху (плотнее, чем на других страницах), нижний держит обёртка, поэтому пропуск секции соседей не раздвигает.
 */
export default function AboutPage() {
  const { location, reviewsShowcase, about } = siteConfig;
  const tilesApiKey = getYandexTilesApiKey();
  const view = buildAboutView({
    page,
    aboutFacts: about.facts,
    distances: location.distances,
    reviews: reviewsShowcase,
    sections: getAvailableSections(),
    hasReviewsSection: hasReviews(),
    // Карточка ресторана читает те же слова и фото, что страница ресторана; раздел выключен — карточки нет
    restaurant: getRestaurantSummary(),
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
        {/* Тот же блок, что на главной и в «Контактах»; id — цель кнопки «Узнать больше» из «О Панораме» */}
        <Location
          tilesApiKey={tilesApiKey}
          id={LOCATION_ANCHOR}
          className={`scroll-mt-4 px-6 md:px-12 ${SECTION_GAP_WIDE}`}
        />
        {view.socialProof && (
          <AboutSocialProof
            heading={page.socialProof.heading}
            ctaLabel={page.socialProof.ctaLabel}
            view={view.socialProof}
            highlightsLabel={reviewsShowcase.highlightsLabel}
          />
        )}
        <HotelContactBlock {...siteConfig.contactBlocks.about} headingId="about-contact-heading" className={SECTION_GAP} />
        <CompactBooking className="mt-8 md:mt-10" />
      </main>
      <Footer />
    </>
  );
}
