import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { siteConfig } from "@/config/site.config";
import { Footer } from "@/components/landing/Footer";
import { ContactsHero } from "@/components/contacts/ContactsHero";
import { ContactsMapStateProvider } from "@/components/contacts/ContactsMapState";
import { ContactsLocation } from "@/components/contacts/ContactsLocation";
import { ContactsDepartments, ContactsHowToGet, ContactsSocials } from "@/components/contacts/ContactsSections";
import { buildContactsView } from "@/lib/contactsPage";
import { hotelMapUrl } from "@/lib/hotelContactLinks";
import { getHotelContacts } from "@/lib/hotelContacts";
import { getDepartmentContacts } from "@/lib/hotelDepartmentContacts";
import { getHotelSocialLinks } from "@/lib/hotelSocialLinks";
import { getYandexTilesApiKey } from "@/lib/mapTiles";
import { isSectionAvailable } from "@/lib/siteSections";

const page = siteConfig.contactsPage;

// Контакты, точка и контакты подразделений меняются в админке, ключ тайлов читается на каждый запрос
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: `${page.meta.title} — ${siteConfig.business.name}`,
  description: page.meta.description,
};

/**
 * «Контакты» — фиксированная страница: быстро связаться с отелем и понять, как добраться. Содержимое студийное
 * (siteConfig.contactsPage), данные — контакты отеля и подразделений из базы; настроек композиции у владельца
 * нет. Порядок секций фиксирован, секция без данных не оставляет ни заголовка, ни отступа
 * (lib/contactsPage.ts). Раздел можно отключить в siteConfig.sections — тогда страницы нет (404).
 */
export default function ContactsPage() {
  if (!isSectionAvailable("contacts")) notFound();

  const contacts = getHotelContacts();
  const view = buildContactsView({
    page,
    contacts,
    departments: getDepartmentContacts(),
    socialLinks: getHotelSocialLinks(),
    distances: siteConfig.location.distances,
    mapUrl: hotelMapUrl(contacts),
    tilesApiKey: getYandexTilesApiKey(),
    mapZoom: siteConfig.location.mapZoom,
  });

  return (
    <>
      <main className="px-6 pb-16 pt-8 md:px-12 md:pb-20 md:pt-10">
        <ContactsMapStateProvider>
        <div className="mx-auto max-w-[var(--container-width)]">
          <ContactsHero
            heading={page.hero.heading}
            intro={page.hero.intro}
            image={page.hero.image}
            crumbLabel={page.breadcrumbLabel}
            main={view.main}
            hasMain={view.hasMain}
            routeLabel={siteConfig.location.routeButtonLabel}
          />
          {view.location && <ContactsLocation view={view.location} routeLabel={siteConfig.location.routeButtonLabel} />}
          {view.howToGet && <ContactsHowToGet view={view.howToGet} />}
          {view.departments && <ContactsDepartments view={view.departments} />}
          {view.socials && <ContactsSocials view={view.socials} />}
        </div>
        </ContactsMapStateProvider>
      </main>
      <Footer />
    </>
  );
}
