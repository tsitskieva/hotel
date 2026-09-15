import type { Metadata } from "next";
import { siteConfig } from "@/config/site.config";
import { Footer } from "@/components/landing/Footer";
import { BookingProvider } from "@/components/booking/BookingProvider";
import { BookingUrlWriter } from "@/components/booking/BookingUrlWriter";
import { HeaderCtaFocusBridge } from "@/components/booking/HeaderCtaFocusBridge";
import { RoomsCatalog } from "@/components/rooms-catalog/RoomsCatalog";

export const metadata: Metadata = {
  title: `Номера и люксы — ${siteConfig.business.name}`,
  description: siteConfig.roomsPage.intro,
};

/**
 * Каталог номеров — страница принятия решения: даты → гости → доступность → отличия категорий →
 * цена → выбор. Собственного состояния бронирования не заводит: тот же BookingProvider, что
 * на главной, поэтому даты из ссылки (/rooms?checkIn=…) подхватываются BookingUrlSync,
 * а проверка занятости стартует сама.
 */
export default function RoomsPage() {
  return (
    <>
      <BookingProvider>
        <HeaderCtaFocusBridge target="rooms" />
        <BookingUrlWriter />
        <RoomsCatalog />
      </BookingProvider>
      <Footer />
    </>
  );
}
