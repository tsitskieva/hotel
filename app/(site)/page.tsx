import { About } from "@/components/landing/About";
import { Care } from "@/components/landing/Care";
import { DirectBooking } from "@/components/landing/DirectBooking";
import { Faq } from "@/components/landing/Faq";
import { Footer } from "@/components/landing/Footer";
import { Hero } from "@/components/landing/Hero";
import { Location } from "@/components/landing/Location";
import { Reviews } from "@/components/landing/Reviews";
import { ReviewsTransition } from "@/components/landing/ReviewsTransition";
import { Rooms } from "@/components/landing/Rooms";
import { BookingProvider } from "@/components/booking/BookingProvider";
import { CatalogProvider } from "@/components/catalog/CatalogProvider";
import { getBookingMode } from "@/lib/bookingMode";
import { listActiveServices } from "@/lib/db/services";
import { getHomeCare } from "@/lib/homeCare";
import { getHomeLeisure } from "@/lib/homeLeisure";
import { getYandexTilesApiKey } from "@/lib/mapTiles";
import { getActiveRooms } from "@/lib/rooms";
import { leisureConfig } from "@/config/things-to-do.config";
import { LeisurePopupProvider } from "@/components/leisure/LeisurePopup";
import { hasReviews } from "@/lib/reviews";
import { isSectionPageAvailable } from "@/lib/sitePages";
import { siteConfig } from "@/config/site.config";


// Цены и состав номеров меняются в админке — страница собирается на каждый запрос,
// иначе гость видел бы цены, вмороженные в сборку.
export const dynamic = "force-dynamic";

export default function Home() {
  // «Сервис и забота» — из базы; нет блока (выключен, неполный, меньше двух доступных услуг) — нет секции
  const care = getHomeCare();
  // «Городские места рядом» — выбор владельца из каталога «Чем заняться»; пусто — тёмной полосы нет
  const places = getHomeLeisure();
  const allPlacesHref = isSectionPageAvailable("thingsToDo")
    ? (siteConfig.sections.find((section) => section.key === "thingsToDo")?.path ?? null)
    : null;
  return (
    <CatalogProvider rooms={getActiveRooms()} services={listActiveServices()}>
      <BookingProvider bookingMode={getBookingMode()}>
      <Hero />
      <Rooms />
      <About />
      {care && <Care block={care} />}
      <LeisurePopupProvider labels={leisureConfig.page.popup}>
        <Location tilesApiKey={getYandexTilesApiKey()} places={places} allPlacesHref={allPlacesHref} />
      </LeisurePopupProvider>
      {/* Отзывов нет — уходят обе секции: тёмная зона подписана «из отзывов гостей»
          и без отзывов обещает то, чего под ней не будет. Соседи смыкаются сами. */}
      {hasReviews() && (
        <>
          <ReviewsTransition />
          <Reviews />
        </>
      )}
      <DirectBooking />
      <Faq />
      <Footer />
      </BookingProvider>
    </CatalogProvider>
  );
}
