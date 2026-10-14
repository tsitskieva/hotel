import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { BookingFormView } from "@/components/admin/services/BookingFormView";
import { requireSession } from "@/lib/auth/requireSession";
import { listServiceOverview } from "@/lib/servicesAdminView";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Форма заявки" };

/** «Услуги» → «Форма заявки»: состав и порядок услуг, которые гость добавляет к заявке */
export default async function AdminServicesBookingFormPage() {
  const session = await requireSession();
  if (!session) {
    redirect("/admin/login");
  }

  return <BookingFormView services={listServiceOverview()} />;
}
