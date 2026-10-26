import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { siteConfig } from "@/config/site.config";
import { Footer } from "@/components/landing/Footer";
import { ContactsHero } from "@/components/contacts/ContactsHero";
import { ContactsMainCards } from "@/components/contacts/ContactsMainCards";
import { ContactsMapStateProvider } from "@/components/contacts/ContactsMapState";
import { ContactsLocationSection } from "@/components/contacts/ContactsLocationSection";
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
  const tilesApiKey = getYandexTilesApiKey();
  const view = buildContactsView({
    page,
    contacts,
    departments: getDepartmentContacts(),
    socialLinks: getHotelSocialLinks(),
    distances: siteConfig.location.distances,
    mapUrl: hotelMapUrl(contacts),
    tilesApiKey,
  });

  return (
    <>
      <main className="pb-16 md:pb-20">
        <ContactsMapStateProvider>
          <ContactsHero
            eyebrow={page.hero.eyebrow}
            heading={page.hero.heading}
            intro={page.hero.intro}
            image={page.hero.image}
            crumbLabel={page.breadcrumbLabel}
          />
          {/* Основные контакты — отдельный блок под плашкой, без наложения на фото; нет ни одного контакта — блока нет */}
          <div className="px-6 pt-8 md:px-12 md:pt-10">
            <div className="mx-auto max-w-[var(--container-width)]">
              {view.hasMain && <ContactsMainCards main={view.main} routeLabel={siteConfig.location.routeButtonLabel} />}
              <ContactsLocationSection tilesApiKey={tilesApiKey} />
              {view.howToGet && <ContactsHowToGet view={view.howToGet} />}
              {view.departments && <ContactsDepartments view={view.departments} />}
              {view.socials && <ContactsSocials view={view.socials} />}
            </div>
          </div>
        </ContactsMapStateProvider>
      </main>
      <Footer />
    </>
  );
}
