import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { ServiceEditor } from "@/components/admin/services/ServiceEditor";
import { requireSession } from "@/lib/auth/requireSession";
import { getServiceForAdmin, publishedCounts } from "@/lib/db/services";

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

  return <ServiceEditor key={service.id} service={service} counts={publishedCounts()} />;
}
