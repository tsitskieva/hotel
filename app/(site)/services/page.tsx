import type { Metadata } from "next";
import { siteConfig } from "@/config/site.config";
import { Footer } from "@/components/landing/Footer";
import { Breadcrumbs } from "@/components/layout/Breadcrumbs";
import { ContactCta } from "@/components/layout/ContactCta";
import { getExpandedIntro } from "@/lib/db/services";
import { getExpandedPromos } from "@/lib/expandedServices";
import { getKeyServiceCards, getOrdinaryServiceCatalog } from "@/lib/showcase";
import { contentLinkHref } from "@/lib/sitePages";
import { PageHero } from "@/components/layout/PageHero";
import { PageHeroBadges } from "@/components/layout/PageHeroBadges";
import { serviceCategoryIcons } from "@/components/services/ServiceIcons";
import { FeaturedServices } from "@/components/services/FeaturedServices";
import { ServiceCatalog } from "@/components/services/ServiceCatalog";
import { ExpandedPromos } from "@/components/services/ExpandedPromos";
import { BookingCta } from "@/components/services/BookingCta";
import { ServicePopupProvider } from "@/components/services/ServicePopup";

const page = siteConfig.servicesPage;

// «Ключевые услуги», список «Ещё для вашего комфорта», промо расширенных и цены редактируются в админке — страница собирается на каждый запрос
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: `${page?.meta.title ?? "Услуги отеля"} — ${siteConfig.business.name}`,
  description: page?.meta.description,
};

/**
 * Продающая страница услуг: сначала расширенные (со своей страницей) и ключевые — сервисы, влияющие на
 * выбор отеля, затем справочник мелочей. Каждая секция опциональна — нет данных, нет секции, соседние смыкаются: вертикальный
 * отступ у каждой секции только сверху, нижний держит обёртка.
 */
export default function ServicesPage() {
  // «Ключевые услуги» — из единой модели услуг (lib/showcase.ts): состав и порядок задаёт владелец,
  // стоимость — факт карточки из цены заявки. Заголовок и подпись секции — тексты страницы в конфиге
  const items = page?.featured ? getKeyServiceCards() : [];
  // «Ещё для вашего комфорта» — тоже из единой модели: категории и обычные услуги ведёт владелец.
  // Из конфига — только заголовки секции; список категорий в конфиге — источник переноса, не сайта
  const catalog = page?.catalog ? getOrdinaryServiceCatalog() : [];
  // Промо расширенных услуг (C8) — из единой модели, те же правила, что у страниц услуг. Фиксированный
  // тизер из конфига (servicesPage.teaser) сайт больше не показывает: он только источник переноса
  const promos = getExpandedPromos();
  const crumbs = [{ label: "Главная", href: "/" }, { label: page?.meta.title ?? "Услуги отеля" }];

  return (
    <>
      <main className="pb-20 md:pb-28">
        {page?.hero ? (
          <PageHero
            breadcrumbs={<Breadcrumbs tone="onPhoto" separator="slash" items={crumbs} />}
            eyebrow={page.hero.eyebrow}
            heading={page.hero.heading}
            caption={page.hero.text}
            image={page.hero.image}
            aside={
              page.hero.badges?.length ? (
                <PageHeroBadges
                  items={page.hero.badges.map((badge) => {
                    const Icon = serviceCategoryIcons[badge.icon];
                    return { key: badge.title, icon: <Icon aria-hidden />, title: badge.title };
                  })}
                />
              ) : undefined
            }
            dense
            headingId="services-hero-heading"
          />
        ) : (
          <div className="px-6 md:px-12 pt-10 md:pt-14">
            <div className="max-w-[var(--container-width)] mx-auto">
              <Breadcrumbs items={crumbs} />
              <h1 className="sr-only">{page?.meta.title ?? "Услуги отеля"}</h1>
            </div>
          </div>
        )}

        {/* Порядок блоков: расширенные → ключевые → «Ещё для вашего комфорта» → «Не нашли нужную услугу?».
            Пустой блок не оставляет ни заголовка, ни отступа */}
        <ExpandedPromos promos={promos} intro={promos.length > 1 ? getExpandedIntro() : undefined} />

        {page?.featured && (
          <FeaturedServices heading={page.featured.heading} caption={page.featured.caption} items={items} statusLabels={page.statusLabels} />
        )}

        {/* Окно подробностей — только у строк обычных услуг */}
        {page?.catalog && (
          <ServicePopupProvider labels={{ ...page.popup, contactHref: contentLinkHref(page.popup.contactHref) ?? "" }} statusLabels={page.statusLabels}>
            <ServiceCatalog
              eyebrow={page.catalog.eyebrow}
              heading={page.catalog.heading}
              subheading={page.catalog.subheading}
              categories={catalog}
            />
          </ServicePopupProvider>
        )}

        {page?.help && (
          <div className="px-6 md:px-12 pt-20 md:pt-28">
            <div className="max-w-[var(--container-width)] mx-auto">
              <ContactCta block={page.help} />
            </div>
          </div>
        )}
      </main>

      {page?.bookingCta && <BookingCta {...page.bookingCta} />}
      <Footer />
    </>
  );
}
