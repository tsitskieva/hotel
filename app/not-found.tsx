import type { Metadata } from "next";
import { siteConfig } from "@/config/site.config";
import { Header } from "@/components/layout/Header";
import { HotelContactsProvider } from "@/components/layout/HotelContactsProvider";
import { Footer } from "@/components/landing/Footer";
import { NotFoundScreen } from "@/components/layout/NotFoundScreen";
import { getHotelContacts } from "@/lib/hotelContacts";
import { getAvailableSections } from "@/lib/siteSections";

export const metadata: Metadata = {
  title: `${siteConfig.notFound.page.title} — ${siteConfig.business.name}`,
};

/**
 * Любой адрес, которого нет на сайте. Корневая страница рендерится вне app/(site)/layout.tsx,
 * поэтому шапку, подвал и контакты отеля для шапки подключает сама — иначе гость попадал бы на
 * голую страницу без навигации. Заменяет английскую страницу Next по умолчанию.
 */
export default function NotFound() {
  const texts = siteConfig.notFound.page;
  return (
    <HotelContactsProvider contacts={getHotelContacts()}>
      <Header sections={getAvailableSections()} />
      <NotFoundScreen
        heading={texts.heading}
        body={texts.body}
        actions={[
          { label: texts.homeAction, href: "/" },
          { label: texts.roomsAction, href: "/rooms" },
        ]}
      />
      <Footer />
    </HotelContactsProvider>
  );
}
