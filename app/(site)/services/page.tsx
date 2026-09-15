import type { Metadata } from "next";
import { siteConfig } from "@/config/site.config";
import { Footer } from "@/components/landing/Footer";
import { Breadcrumbs } from "@/components/layout/Breadcrumbs";
import { ContactCta } from "@/components/layout/ContactCta";
import { formatServicePrice } from "@/components/booking/formatting";
import { ServicesHero } from "@/components/services/ServicesHero";
import { FeaturedServices } from "@/components/services/FeaturedServices";
import { ServiceCatalog } from "@/components/services/ServiceCatalog";
import { FeatureTeaser } from "@/components/services/FeatureTeaser";
import { BookingCta } from "@/components/services/BookingCta";
import type { ServiceCardData } from "@/components/services/ServiceCard";
import type { FeaturedService } from "@/types";

const page = siteConfig.servicesPage;

export const metadata: Metadata = {
  title: `${page?.meta.title ?? "Услуги отеля"} — ${siteConfig.business.name}`,
  description: page?.meta.description,
};

/**
 * Цена карточки берётся только из siteConfig.services — той же записи, по которой считают форма
 * бронирования и сервер. Опечатка в serviceId не должна тихо спрятать цену: страница собирается
 * статически, поэтому ошибка остановит `next build` и будет видна сразу в dev.
 */
function withPrice(service: FeaturedService): ServiceCardData {
  if (!service.serviceId) return service;
  const source = siteConfig.services.find((s) => s.id === service.serviceId);
  if (!source) {
    throw new Error(
      `servicesPage.featured: у услуги "${service.id}" serviceId "${service.serviceId}" не найден в siteConfig.services`
    );
  }
  return { ...service, priceLabel: formatServicePrice(source) };
}

/**
 * Продающая страница услуг: сначала сервисы, влияющие на выбор отеля, затем справочник
 * мелочей. Каждая секция опциональна — нет данных, нет секции, соседние смыкаются: вертикальный
 * отступ у каждой секции только сверху, нижний держит обёртка.
 */
export default function ServicesPage() {
  const featuredItems = page?.featured?.items.map(withPrice) ?? [];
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
            items={featuredItems}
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
