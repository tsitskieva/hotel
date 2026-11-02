import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { BookingFormView } from "@/components/admin/services/BookingFormView";
import { requireSession } from "@/lib/auth/requireSession";
import { getBookingFormSettings } from "@/lib/db/bookingFormSettings";
import { listServiceCategories } from "@/lib/db/serviceCategories";
import { listServiceOverview } from "@/lib/servicesAdminView";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Форма заявки" };

/** «Услуги» → «Форма заявки»: настройки формы, состав и порядок услуг, которые гость добавляет к заявке */
export default async function AdminServicesBookingFormPage() {
  const session = await requireSession();
  if (!session) {
    redirect("/admin/login");
  }

  const categories = listServiceCategories().map(({ key, name, icon }) => ({ key, name, icon }));
  return <BookingFormView services={listServiceOverview()} settings={getBookingFormSettings()} categories={categories} />;
}
