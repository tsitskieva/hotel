import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { ExpandedServicesSection } from "@/components/admin/services/ExpandedServicesSection";
import { KeyServicesSection } from "@/components/admin/services/KeyServicesSection";
import { OrdinaryCatalogSection, type OrdinaryCategory } from "@/components/admin/services/OrdinaryCatalogSection";
import { requireSession } from "@/lib/auth/requireSession";
import { listServiceCategories } from "@/lib/db/serviceCategories";
import { getExpandedIntro, listKeyEntityIds, listOrdinaryByCategory, listShownExpanded, listShownKeyIds } from "@/lib/db/services";
import { getExpandedPromos } from "@/lib/expandedServices";
import { listServiceOverview } from "@/lib/servicesAdminView";
import { getKeyServiceCards, getOrdinaryServiceCatalog } from "@/lib/showcase";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Страница «Услуги»" };

/**
 * «Услуги» → «Страница „Услуги“»: публичная композиция — ключевые услуги, каталог по категориям и
 * особые возможности. Счётчики «на сайте» берутся из публичных читателей, то есть показывают то, что
 * гость видит, а не то, что отмечено к показу.
 */
export default async function AdminServicesSitePage() {
  const session = await requireSession();
  if (!session) {
    redirect("/admin/login");
  }

  const services = listServiceOverview();
  const ordinary = listOrdinaryByCategory();
  const categories: OrdinaryCategory[] = listServiceCategories().map((category) => ({
    key: category.key,
    name: category.name,
    defaultName: category.defaultName,
    customName: category.customName,
    enabled: category.enabled,
    shown: ordinary.get(category.key)?.shown ?? [],
    hidden: ordinary.get(category.key)?.hidden ?? [],
  }));
  const shownKeyIds = listShownKeyIds();

  // Три самостоятельных контейнера одного стиля; между ними виден фон страницы
  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="text-2xl font-semibold">Страница «Услуги»</h1>
        <p className="mt-1 text-sm opacity-60 max-w-3xl">
          Что и в каком порядке видит гость на странице «Услуги»: расширенные, ключевые, затем остальные. Сами услуги — на экране «Все услуги»; предлагать ли их в заявке —
          на экране «Форма заявки».
        </p>
      </div>

      <div className="flex flex-col gap-4">
        <div className="rounded-2xl bg-card border border-black/5 shadow-sm p-4 md:p-5">
          <ExpandedServicesSection
            services={services}
            shownIds={listShownExpanded().map((item) => item.id)}
            publishedCount={getExpandedPromos().length}
            intro={getExpandedIntro()}
          />
        </div>
        <div className="rounded-2xl bg-card border border-black/5 shadow-sm p-4 md:p-5">
          <KeyServicesSection services={services} order={listKeyEntityIds()} shownIds={shownKeyIds} onSiteCount={getKeyServiceCards().length} />
        </div>
        <div className="rounded-2xl bg-card border border-black/5 shadow-sm p-4 md:p-5">
          <OrdinaryCatalogSection categories={categories} services={services} displayedCount={getOrdinaryServiceCatalog().length} />
        </div>
      </div>
    </div>
  );
}
