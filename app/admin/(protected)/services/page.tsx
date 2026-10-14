import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { AllServicesView } from "@/components/admin/services/AllServicesView";
import { requireSession } from "@/lib/auth/requireSession";
import { listServiceOverview } from "@/lib/servicesAdminView";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Все услуги" };

/** «Услуги» → «Все услуги»: каталог сущностей. Состав страницы и форма заявки — соседние экраны раздела */
export default async function AdminServicesPage() {
  const session = await requireSession();
  if (!session) {
    redirect("/admin/login");
  }

  return <AllServicesView services={listServiceOverview()} />;
}
