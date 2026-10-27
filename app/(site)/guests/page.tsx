import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { siteConfig } from "@/config/site.config";
import { guestsPageConfig } from "@/config/guests-page.config";
import { Footer } from "@/components/landing/Footer";
import { GuestsAnchors } from "@/components/guests/GuestsAnchors";
import { GuestsHero } from "@/components/guests/GuestsHero";
import { GuestsSection } from "@/components/guests/GuestsSections";
import { HotelContactBlock } from "@/components/layout/ContactBlock";
import { getPublishedDocuments, getStayRulesDocument } from "@/lib/documents";
import { getHotelContacts } from "@/lib/hotelContacts";
import { resolveGuestsPage } from "@/lib/guestsPage";
import { getLegalDetails } from "@/lib/legalDetails";
import { isSectionPageAvailable } from "@/lib/sitePages";
import { isSectionAvailable } from "@/lib/siteSections";

// Реквизиты и документы правит владелец: страница собирается на каждый запрос, и скрытый или удалённый
// документ пропадает из списка и из ссылки «Полные правила проживания» сразу
export const dynamic = "force-dynamic";

const config = guestsPageConfig;

export const metadata: Metadata = {
  title: `${config.meta.title} — ${siteConfig.business.name}`,
  description: config.meta.description,
};

/**
 * «Гостям»: фиксированная информационная страница до бронирования и перед проживанием. Содержимое задаёт
 * студия (config/guests-page.config.ts), владелец через админку ведёт только реквизиты и PDF-документы.
 * Секции без данных не выводятся вместе со своими якорями; раздел можно отключить в siteConfig.sections.
 */
export default function GuestsPage() {
  if (!isSectionAvailable("guests")) notFound();

  const { stayPolicy } = siteConfig;
  const page = resolveGuestsPage(config, {
    facts: { checkIn: stayPolicy.checkIn, checkOut: stayPolicy.checkOut, extraBed: stayPolicy.extraBed },
    legal: getLegalDetails(),
    documents: getPublishedDocuments(),
    rulesDocument: getStayRulesDocument(),
    contacts: getHotelContacts(),
    contactsPageAvailable: isSectionPageAvailable("contacts"),
  });

  return (
    <>
      <main className="pb-16 md:pb-20">
        <GuestsHero eyebrow={config.eyebrow} heading={config.heading} intro={config.intro} image={config.heroImage} crumbLabel={config.breadcrumbLabel} />
        {/* Якорная навигация держит свой верхний отступ (mt-5 / mt-6); к нему добавляется небольшой, чтобы зазор под плашкой был обычным */}
        <div className="px-6 pt-3 md:px-12 md:pt-4">
          <div className="mx-auto max-w-[var(--container-width)]">
            <GuestsAnchors anchors={page.anchors} />
            {page.sections.map((section) => (
              <GuestsSection key={section.id} section={section} />
            ))}
          </div>
        </div>
        {/* После справочной информации и реквизитов (последняя секция страницы); выбора дат на странице нет */}
        <HotelContactBlock {...siteConfig.contactBlocks.guests} headingId="guests-contact-heading" className="pt-8 md:pt-11" />
      </main>
      <Footer />
    </>
  );
}
