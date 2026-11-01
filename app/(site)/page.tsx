import { About } from "@/components/landing/About";
import { Care } from "@/components/landing/Care";
import { DirectBooking } from "@/components/landing/DirectBooking";
import { Faq } from "@/components/landing/Faq";
import { Footer } from "@/components/landing/Footer";
import { Hero } from "@/components/landing/Hero";
import { Leisure } from "@/components/landing/Leisure";
import { Location } from "@/components/landing/Location";
import { Restaurant } from "@/components/landing/Restaurant";
import { Reviews } from "@/components/landing/Reviews";
import { Rooms } from "@/components/landing/Rooms";
import { BookingProvider } from "@/components/booking/BookingProvider";
import { BookingUrlWriter } from "@/components/booking/BookingUrlWriter";
import { CatalogProvider } from "@/components/catalog/CatalogProvider";
import { getBookingMode } from "@/lib/bookingMode";
import { listActiveServices } from "@/lib/db/services";
import { getHomeCare } from "@/lib/homeCare";
import { getHomeLeisure } from "@/lib/homeLeisure";
import { getHomeRestaurant } from "@/lib/restaurant";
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
  // «Идеи для вашего отдыха» — выбор владельца из каталога «Чем заняться»; пусто — секции нет
  // Ресторан — по доступности раздела «Ресторан»; нет — секции нет
  const places = getHomeLeisure();
  const restaurant = getHomeRestaurant();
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
      {restaurant && <Restaurant restaurant={restaurant} />}
      <LeisurePopupProvider labels={leisureConfig.page.popup}>
        <Location tilesApiKey={getYandexTilesApiKey()} />
        <Leisure places={places} allPlacesHref={allPlacesHref} />
      </LeisurePopupProvider>
      {/* Отзывов нет — секции нет, соседи смыкаются сами */}
      {hasReviews() && <Reviews />}
      <Faq />
      <DirectBooking />
      {/* Даты в адресе: кнопка «Забронировать» в шапке (она вне провайдера) несёт их на страницу бронирования  Последним: иначе первая запись сотрёт даты из адреса раньше, чем форма выше их прочтёт */}
      <BookingUrlWriter />
      <Footer />
      </BookingProvider>
    </CatalogProvider>
  );
}
