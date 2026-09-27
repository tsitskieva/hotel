import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { ServiceForm } from "@/components/admin/services/ServiceForm";
import { requireSession } from "@/lib/auth/requireSession";
import { listServices } from "@/lib/db/services";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Услуги" };

export default async function AdminServicesPage() {
  const session = await requireSession();
  if (!session) {
    redirect("/admin/login");
  }

  const services = listServices();
  const active = services.filter((service) => service.isActive);
  const withdrawn = services.filter((service) => !service.isActive);

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-3xl font-semibold">Услуги</h1>
        <p className="mt-1 text-sm opacity-60 max-w-3xl">
          Список услуг, которые гость может добавить к заявке. Цена сразу применяется к новым броням
          и показывается на сайте; у уже созданных броней сумма не меняется. Услуга не удаляется
          насовсем — её можно убрать из списка, и прошлые брони с ней останутся понятными.
        </p>
      </div>

      {active.map((service) => (
        <ServiceForm key={service.id} service={service} />
      ))}

      {active.length === 0 && (
        <div className="bg-card rounded-2xl shadow-sm p-8 text-center">
          <p className="font-medium">Услуг пока нет</p>
          <p className="mt-1 text-sm opacity-60">Добавьте первую — она появится в форме заявки на сайте.</p>
        </div>
      )}

      <ServiceForm />

      {withdrawn.length > 0 && (
        <section className="flex flex-col gap-4">
          <h2 className="text-xl font-semibold">Убранные из списка</h2>
          <p className="-mt-2 text-sm opacity-60">
            Гостю не предлагаются. Остаются здесь, потому что на них ссылаются прошлые брони.
          </p>
          {withdrawn.map((service) => (
            <ServiceForm key={service.id} service={service} />
          ))}
        </section>
      )}
    </div>
  );
}
