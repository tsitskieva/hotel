import type { Metadata } from "next";
import { siteConfig } from "@/config/site.config";
import { Footer } from "@/components/landing/Footer";
import { Breadcrumbs } from "@/components/layout/Breadcrumbs";
import { ContactCta } from "@/components/layout/ContactCta";
import { formatServicePrice } from "@/components/booking/formatting";
import { getFeaturedCards } from "@/lib/showcase";
import { ServicesHero } from "@/components/services/ServicesHero";
import { FeaturedServices } from "@/components/services/FeaturedServices";
import { ServiceCatalog } from "@/components/services/ServiceCatalog";
import { FeatureTeaser } from "@/components/services/FeatureTeaser";
import { BookingCta } from "@/components/services/BookingCta";
import type { ServiceCardData } from "@/components/services/ServiceCard";

const page = siteConfig.servicesPage;

// «Ключевые услуги» и цены редактируются в админке — страница собирается на каждый запрос
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: `${page?.meta.title ?? "Услуги отеля"} — ${siteConfig.business.name}`,
  description: page?.meta.description,
};

/**
 * Карточки «Ключевых услуг» — из базы (задача 20, этап 9, lib/showcase.ts). Цена — из той же
 * записи услуги, по которой считают форма бронирования и сервер; у услуги, снятой с предложения,
 * карточка без цены. Заголовок и подпись секции — тексты страницы в конфиге.
 */
function featuredItems(): ServiceCardData[] {
  return getFeaturedCards().map(({ card, price }) => (price ? { ...card, priceLabel: formatServicePrice(price) } : card));
}

/**
 * Продающая страница услуг: сначала сервисы, влияющие на выбор отеля, затем справочник
 * мелочей. Каждая секция опциональна — нет данных, нет секции, соседние смыкаются: вертикальный
 * отступ у каждой секции только сверху, нижний держит обёртка.
 */
export default function ServicesPage() {
  const items = page?.featured ? featuredItems() : [];
  const hasSupportBlocks = Boolean(page?.teaser || page?.help);

  return (
    <>
      <main className="pb-20 md:pb-28">
        <div className="px-6 md:px-12 pt-10 md:pt-14">
          <div className="max-w-[var(--container-width)] mx-auto">
            <Breadcrumbs items={[{ label: "Главная", href: "/" }, { label: page?.meta.title ?? "Услуги отеля" }]} />
            {page?.hero ? (
              <ServicesHero {...page.hero} />
            ) : (
              <h1 className="sr-only">{page?.meta.title ?? "Услуги отеля"}</h1>
            )}
          </div>
        </div>

        {page?.featured && (
          <FeaturedServices
            heading={page.featured.heading}
            caption={page.featured.caption}
            items={items}
            statusLabels={page.statusLabels}
          />
        )}

        {page?.catalog && <ServiceCatalog {...page.catalog} />}

        {hasSupportBlocks && (
          <div className="px-6 md:px-12 pt-20 md:pt-28">
            <div className="max-w-[var(--container-width)] mx-auto flex flex-col gap-6 md:gap-8">
              {page?.teaser && <FeatureTeaser {...page.teaser} />}
              {page?.help && <ContactCta block={page.help} />}
            </div>
          </div>
        )}
      </main>

      {page?.bookingCta && <BookingCta {...page.bookingCta} />}
      <Footer />
    </>
  );
}
