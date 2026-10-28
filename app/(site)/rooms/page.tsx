import type { Metadata } from "next";
import { siteConfig } from "@/config/site.config";
import { Footer } from "@/components/landing/Footer";
import { BookingProvider } from "@/components/booking/BookingProvider";
import { BookingUrlWriter } from "@/components/booking/BookingUrlWriter";
import { HeaderCtaFocusBridge } from "@/components/booking/HeaderCtaFocusBridge";
import { RoomsCatalog } from "@/components/rooms-catalog/RoomsCatalog";
import { RoomsViewBootstrap } from "@/components/rooms-catalog/RoomsViewBootstrap";
import { CatalogProvider } from "@/components/catalog/CatalogProvider";
import { getBookingMode } from "@/lib/bookingMode";
import { getRoomsCatalogViewSetting } from "@/lib/db/roomsCatalogView";
import { listActiveServices } from "@/lib/db/services";
import { getActiveRooms } from "@/lib/rooms";
import { resolveCatalogDefaultView } from "@/lib/roomsCatalogView";


export const metadata: Metadata = {
  title: `Номера и люксы — ${siteConfig.business.name}`,
  description: siteConfig.roomsPage.intro,
};

/**
 * Каталог номеров — общий каталог категорий в продаже: отличия категорий → цена → подборка
 * интересных категорий → /booking. Собственного состояния бронирования не заводит: тот же
 * BookingProvider, что на главной, поэтому даты из ссылки (/rooms?checkIn=…) подхватываются
 * BookingUrlSync. Даты здесь — только стоимость периода и переход дальше: занятость каталог не
 * проверяет (checkAvailability={false}), наличие проверяет /booking. Подборка живёт во вкладке
 * (components/rooms-catalog/useRoomsShortlist.ts) и уходит в /booking адресом.
 *
 * Начальный вид («Список» / «Сетка») считается здесь: настройка владельца «Вид каталога по умолчанию»
 * и, при «Автоматически», число категорий каталога — тех же, что получает каталог, то есть до поиска,
 * фильтров и дат. Выбор гостя в этой вкладке накладывает клиент (useGuestCatalogView).
 */
// Цены и состав номеров меняются в админке — страница собирается на каждый запрос,
// иначе гость видел бы цены, вмороженные в сборку.
export const dynamic = "force-dynamic";

export default function RoomsPage() {
  const rooms = getActiveRooms();
  const defaultView = resolveCatalogDefaultView(getRoomsCatalogViewSetting(), rooms.length);

  return (
    <>
      <CatalogProvider rooms={rooms} services={listActiveServices()}>
        <BookingProvider bookingMode={getBookingMode()} checkAvailability={false}>
          <HeaderCtaFocusBridge target="rooms" />
          <BookingUrlWriter />
          <RoomsCatalog defaultView={defaultView} viewScript={<RoomsViewBootstrap />} />
        </BookingProvider>
      </CatalogProvider>
      <Footer />
    </>
  );
}
