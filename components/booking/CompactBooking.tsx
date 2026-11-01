import { BookingProvider } from "@/components/booking/BookingProvider";
import { BookingUrlWriter } from "@/components/booking/BookingUrlWriter";
import { DirectBookingCompact } from "@/components/booking/DirectBookingCompact";
import { CatalogProvider } from "@/components/catalog/CatalogProvider";
import { getBookingMode } from "@/lib/bookingMode";
import { listActiveServices } from "@/lib/db/services";
import { getActiveRooms } from "@/lib/rooms";

/**
 * Компактный выбор дат со своим состоянием бронирования — для серверных страниц, на которых провайдера бронирования нет
 * (`/about`, `/services`, `/restaurant`, `/things-to-do`). Состояние то же, что у главной (`BookingProvider` с проверкой занятости,
 * `CatalogProvider` с номерами и услугами): даты из адреса (`?checkIn=…&checkOut=…`) подхватывает прежний `BookingUrlSync`, а между
 * страницами даты не хранятся — так устроен весь сайт, отдельного хранилища нет. Страница вызывает компонент один раз.
 */
export function CompactBooking({ className }: { className?: string }) {
  return (
    <CatalogProvider rooms={getActiveRooms()} services={listActiveServices()}>
      <BookingProvider bookingMode={getBookingMode()}>
        <DirectBookingCompact className={className} />
        <BookingUrlWriter />
      </BookingProvider>
    </CatalogProvider>
  );
}
