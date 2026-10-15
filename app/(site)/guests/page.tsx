import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { siteConfig } from "@/config/site.config";
import { guestsPageConfig } from "@/config/guests-page.config";
import { Footer } from "@/components/landing/Footer";
import { Breadcrumbs } from "@/components/layout/Breadcrumbs";
import { GuestsAnchors } from "@/components/guests/GuestsAnchors";
import { GuestsHero } from "@/components/guests/GuestsHero";
import { GuestsSection } from "@/components/guests/GuestsSections";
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
      <main className="px-6 pb-16 pt-8 md:px-12 md:pb-20 md:pt-10">
        <div className="mx-auto max-w-[var(--container-width)]">
          <Breadcrumbs items={[{ label: "Главная", href: "/" }, { label: config.breadcrumbLabel }]} />
          <GuestsHero heading={config.heading} intro={config.intro} image={config.heroImage} />
          <GuestsAnchors anchors={page.anchors} />
          {page.sections.map((section) => (
            <GuestsSection key={section.id} section={section} />
          ))}
        </div>
      </main>
      <Footer />
    </>
  );
}
