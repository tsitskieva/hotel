import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { siteConfig } from "@/config/site.config";
import { leisureConfig } from "@/config/things-to-do.config";
import { CompactBooking } from "@/components/booking/CompactBooking";
import { Footer } from "@/components/landing/Footer";
import { LeisureCatalog } from "@/components/leisure/LeisureCatalog";
import { LeisureGuideBlock } from "@/components/leisure/LeisureGuideBlock";
import { LeisureHero } from "@/components/leisure/LeisureHero";
import { LeisurePopupProvider } from "@/components/leisure/LeisurePopup";
import { getGuideContacts, getLeisureContext, getLeisureViews } from "@/lib/leisure";
import { leisureMapEnabled } from "@/lib/leisureView";
import { getYandexTilesApiKey } from "@/lib/mapTiles";
import { isSectionAvailable } from "@/lib/siteSections";

const page = leisureConfig.page;

// Каталог и контакты меняются в админке, ключ тайлов читается на каждый запрос (lib/mapTiles.ts)
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: `${page.meta.title} — ${siteConfig.business.name}`,
  description: page.meta.description,
};

/**
 * «Чем заняться»: подборка идей для отдыха — места Дагестана, экскурсии, активный отдых, места недалеко от отеля и активности
 * самого отеля. Объекты ведёт владелец в админке (каталог в базе), тексты страницы — студия (config/things-to-do.config.ts).
 * Порядок: Hero → фильтр и каталог (первые шесть, «Показать ещё») → карта впечатлений (если есть ключ тайлов и внешние объекты с
 * координатами) → «Экскурсии с гидом» → компактный выбор дат → подвал. Раздел недоступен
 * (выключен или без опубликованных объектов) — 404, как и в навигации.
 */
export default function ThingsToDoPage() {
  if (!isSectionAvailable("thingsToDo")) notFound();

  const views = getLeisureViews();
  const context = getLeisureContext();
  const apiKey = getYandexTilesApiKey();

  return (
    <>
      <main className="pb-12 md:pb-16">
        <LeisureHero hero={page.hero} crumbLabel={page.crumbLabel} />
        <LeisurePopupProvider labels={page.popup}>
          <div className="px-6 pt-8 md:px-12 md:pt-10">
            <LeisureCatalog
              views={views}
              texts={page}
              map={{ enabled: leisureMapEnabled(apiKey, views), apiKey, hotelPoint: context.hotelPoint, hotelLabel: siteConfig.business.shortName }}
            />
            <LeisureGuideBlock guide={leisureConfig.guide} contacts={getGuideContacts()} />
          </div>
        </LeisurePopupProvider>
        <CompactBooking className="mt-8 md:mt-10" />
      </main>
      <Footer />
    </>
  );
}
