import { Header } from "@/components/layout/Header";
import { HotelContactsProvider } from "@/components/layout/HotelContactsProvider";
import { RequestReminder } from "@/components/booking/RequestReminder";
import { getHotelContacts } from "@/lib/hotelContacts";
import { getAvailableSections } from "@/lib/siteSections";

export default function SiteLayout({ children }: { children: React.ReactNode }) {
  return (
    // Контакты отеля из базы — шапке, меню и клиентским блокам страниц (см. HotelContactsProvider);
    // разделы — уже доступные (getAvailableSections): своих условий шапка не пишет
    <HotelContactsProvider contacts={getHotelContacts()}>
      <Header sections={getAvailableSections()} />
      {children}
      {/* Напоминание о заявке, запомненной в браузере (раздел 9). Нечего напоминать —
          компонент ничего не рисует, и сайт выглядит ровно как раньше. */}
      <RequestReminder />
    </HotelContactsProvider>
  );
}
