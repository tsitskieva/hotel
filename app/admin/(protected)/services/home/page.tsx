import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { HomeCareScreen } from "@/components/admin/services/HomeCareScreen";
import { requireSession } from "@/lib/auth/requireSession";
import { getHomeCareAdminState } from "@/lib/homeCareAdmin";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Услуги на главной" };

/**
 * «Услуги» → «На главной»: блок «Сервис и забота» на главной странице сайта — показ, тексты, общее фото,
 * состав, порядок и свой текст пунктов. Доступность услуг — ответы публичных читателей (lib/homeCareAdmin.ts).
 */
export default async function AdminServicesHomePage() {
  const session = await requireSession();
  if (!session) {
    redirect("/admin/login");
  }

  return <HomeCareScreen state={getHomeCareAdminState()} />;
}
