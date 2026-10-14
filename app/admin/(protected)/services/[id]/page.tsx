import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { ServiceEditor } from "@/components/admin/services/ServiceEditor";
import { requireSession } from "@/lib/auth/requireSession";
import { listServiceCategories } from "@/lib/db/serviceCategories";
import { getServiceForAdmin, publishedCounts } from "@/lib/db/services";
import { listServiceOverview } from "@/lib/servicesAdminView";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Услуга" };

export default async function AdminServicePage({ params }: { params: Promise<{ id: string }> }) {
  const session = await requireSession();
  if (!session) {
    redirect("/admin/login");
  }

  const { id } = await params;
  const service = getServiceForAdmin(id);
  if (!service) {
    notFound();
  }

  const overview = listServiceOverview().find((item) => item.id === id);
  if (!overview) {
    notFound();
  }

  const categories = listServiceCategories().map(({ key, name, enabled }) => ({ key, name, enabled }));
  return <ServiceEditor key={service.id} service={service} counts={publishedCounts()} categories={categories} overview={overview} />;
}
