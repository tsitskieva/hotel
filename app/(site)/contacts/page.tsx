import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { siteConfig } from "@/config/site.config";
import { Footer } from "@/components/landing/Footer";
import { ContactsHero } from "@/components/contacts/ContactsHero";
import { ContactsCards } from "@/components/contacts/ContactsCards";
import { ContactsMapStateProvider } from "@/components/contacts/ContactsMapState";
import { ContactsLocationSection } from "@/components/contacts/ContactsLocationSection";
import { ContactsDepartments } from "@/components/contacts/ContactsSections";
import { QrDialogProvider } from "@/components/contacts/MessengerQr";
import { RequisitesBlock } from "@/components/layout/RequisitesBlock";
import { ToastProvider } from "@/components/ui/Toast";
import { buildContactsView } from "@/lib/contactsPage";
import { hotelMapUrl } from "@/lib/hotelContactLinks";
import { getHotelContacts } from "@/lib/hotelContacts";
import { getDepartmentContacts } from "@/lib/hotelDepartmentContacts";
import { getHotelSocialLinks } from "@/lib/hotelSocialLinks";
import { getLegalDetails } from "@/lib/legalDetails";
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
 * «Контакты» — фиксированная страница: быстро связаться с отелем и найти его на карте. Содержимое студийное
 * (siteConfig.contactsPage), данные — контакты отеля, соцсети, подразделения и реквизиты из базы; настроек композиции у
 * владельца нет. Порядок: плашка → «Адрес и соцсети» и «Связаться с отелем» → карта и расположение → «Связаться с отделом» →
 * «Реквизиты» → подвал. Секция без данных не оставляет ни заголовка, ни отступа (lib/contactsPage.ts). Раздел можно отключить
 * в siteConfig.sections — тогда страницы нет (404). Уведомление о копировании и окно QR — одни на страницу.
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
    legal: getLegalDetails(),
    mapUrl: hotelMapUrl(contacts),
    tilesApiKey,
  });

  return (
    <>
      <main className="pb-16 md:pb-20">
        <ToastProvider>
          <QrDialogProvider>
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
                  <ContactsCards connect={view.connect} place={view.place} socialsHeading={page.socials.heading} />
                  <ContactsLocationSection tilesApiKey={tilesApiKey} />
                  {view.departments && <ContactsDepartments view={view.departments} />}
                  {view.requisites && (
                    <RequisitesBlock
                      view={view.requisites}
                      headingId="contacts-requisites-heading"
                      className="mt-10 scroll-mt-4 md:mt-14"
                      headingClassName="text-2xl font-semibold leading-tight lg:text-4xl"
                    />
                  )}
                </div>
              </div>
            </ContactsMapStateProvider>
          </QrDialogProvider>
        </ToastProvider>
      </main>
      <Footer />
    </>
  );
}
