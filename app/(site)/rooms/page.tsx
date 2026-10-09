import type { Metadata } from "next";
import { siteConfig } from "@/config/site.config";
import { Footer } from "@/components/landing/Footer";
import { BookingProvider } from "@/components/booking/BookingProvider";
import { BookingUrlWriter } from "@/components/booking/BookingUrlWriter";
import { HeaderCtaFocusBridge } from "@/components/booking/HeaderCtaFocusBridge";
import { RoomsCatalog } from "@/components/rooms-catalog/RoomsCatalog";
import { CatalogProvider } from "@/components/catalog/CatalogProvider";
import { getBookingMode } from "@/lib/bookingMode";
import { listActiveServices } from "@/lib/db/services";
import { getActiveRooms } from "@/lib/rooms";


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
 */
// Цены и состав номеров меняются в админке — страница собирается на каждый запрос,
// иначе гость видел бы цены, вмороженные в сборку.
export const dynamic = "force-dynamic";

export default function RoomsPage() {
  return (
    <>
      <CatalogProvider rooms={getActiveRooms()} services={listActiveServices()}>
        <BookingProvider bookingMode={getBookingMode()} checkAvailability={false}>
          <HeaderCtaFocusBridge target="rooms" />
          <BookingUrlWriter />
          <RoomsCatalog />
        </BookingProvider>
      </CatalogProvider>
      <Footer />
    </>
  );
}
