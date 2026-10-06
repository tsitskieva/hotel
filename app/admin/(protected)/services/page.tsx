import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { ServicesAmenitiesTabs } from "@/components/admin/ServicesAmenitiesTabs";
import { ServiceList } from "@/components/admin/services/ServiceList";
import { requireSession } from "@/lib/auth/requireSession";
import { listFeaturedForAdmin, listServicesForAdmin } from "@/lib/db/services";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Услуги" };

export default async function AdminServicesPage() {
  const session = await requireSession();
  if (!session) {
    redirect("/admin/login");
  }

  const services = listServicesForAdmin().map(({ id, name, price, unit, isActive, featured }) => ({
    id,
    name,
    price,
    unit,
    isActive,
    featured,
  }));

  return (
    <div className="flex flex-col gap-6">
      <ServicesAmenitiesTabs current="services" />
      <div>
        <h1 className="text-3xl font-semibold">Услуги</h1>
        <p className="mt-1 text-sm opacity-60 max-w-3xl">
          Услуги, которые гость добавляет к заявке, и их карточки на странице «Услуги». Предлагать ли услугу в форме
          заявки и показывать ли её карточку — независимые настройки. Новая услуга сначала выключена. Цена применяется к
          новым заявкам — у уже созданных сумма не меняется.
        </p>
      </div>

      <ServiceList services={services} featured={listFeaturedForAdmin()} />
    </div>
  );
}
