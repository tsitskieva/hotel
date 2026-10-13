import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { ServicesAmenitiesTabs } from "@/components/admin/ServicesAmenitiesTabs";
import { ServiceList } from "@/components/admin/services/ServiceList";
import { requireSession } from "@/lib/auth/requireSession";
import { listServiceCategories } from "@/lib/db/serviceCategories";
import {
  getExpandedIntro,
  listOrdinaryByCategory,
  listServicesForAdmin,
  listShownExpanded,
  listShownKeyIds,
  publishedCounts,
} from "@/lib/db/services";
import { keyTeaserTooLong } from "@/lib/servicePublicRules";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Услуги" };

export default async function AdminServicesPage() {
  const session = await requireSession();
  if (!session) {
    redirect("/admin/login");
  }

  const all = listServicesForAdmin();
  // Для блока «Ключевые услуги»: что нужно карточке и как услуга показана сейчас
  const keyCandidates = all.map((service) => ({
    id: service.id,
    title: service.showcase.displayName?.trim() ? service.showcase.displayName : service.name,
    name: service.name,
    visible: service.public.visible,
    representation: service.public.representation,
    hasImage: service.images.length > 0,
    hasTeaser: Boolean(service.showcase.detailDescription?.trim()),
    teaserTooLong: keyTeaserTooLong(service.showcase.detailDescription),
  }));
  // «Ещё для вашего комфорта»: все системные категории в порядке сайта и их обычные услуги
  const ordinary = listOrdinaryByCategory();
  const categories = listServiceCategories().map((category) => ({
    key: category.key,
    name: category.name,
    defaultName: category.defaultName,
    customName: category.customName,
    enabled: category.enabled,
    shown: ordinary.get(category.key)?.shown ?? [],
    hidden: ordinary.get(category.key)?.hidden ?? [],
  }));
  const categoryLabels = Object.fromEntries(categories.map(({ key, name, enabled }) => [key, { name, enabled }]));
  const services = all.map(({ id, name, price, unit, isActive, public: publicState }) => ({
    id,
    name,
    price,
    unit,
    isActive,
    publicState: { visible: publicState.visible, representation: publicState.representation, category: publicState.category },
  }));

  return (
    <div className="flex flex-col gap-6">
      <ServicesAmenitiesTabs current="services" />
      <div>
        <h1 className="text-3xl font-semibold">Услуги</h1>
        <p className="mt-1 text-sm opacity-60 max-w-3xl">
          Услуги, которые гость добавляет к заявке, и их показ на странице «Услуги». Предлагать ли услугу в форме заявки и
          показывать ли её на сайте — независимые настройки. Новая услуга сначала выключена в обоих. Цена применяется к
          новым заявкам — у уже созданных сумма не меняется.
        </p>
      </div>

      <ServiceList
        services={services}
        counts={publishedCounts()}
        keyCandidates={keyCandidates}
        shownKeys={listShownKeyIds()}
        categories={categories}
        categoryLabels={categoryLabels}
        expandedShown={listShownExpanded()}
        expandedIntro={getExpandedIntro()}
      />
    </div>
  );
}
