import { Header } from "@/components/layout/Header";
import { HotelContactsProvider } from "@/components/layout/HotelContactsProvider";
import { RequestReminder } from "@/components/booking/RequestReminder";
import { getHotelContacts } from "@/lib/hotelContacts";

export default function SiteLayout({ children }: { children: React.ReactNode }) {
  return (
    // Контакты отеля из базы — шапке, меню и клиентским блокам страниц (см. HotelContactsProvider)
    <HotelContactsProvider contacts={getHotelContacts()}>
      <Header />
      {children}
      {/* Напоминание о заявке, запомненной в браузере (раздел 9). Нечего напоминать —
          компонент ничего не рисует, и сайт выглядит ровно как раньше. */}
      <RequestReminder />
    </HotelContactsProvider>
  );
}
