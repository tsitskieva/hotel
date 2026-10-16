import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { LeisureHomeScreen } from "@/components/admin/leisure/LeisureHomeScreen";
import { requireSession } from "@/lib/auth/requireSession";
import { getHomeLeisureAdminState } from "@/lib/homeLeisure";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Чем заняться на главной" };

/**
 * «Чем заняться» → «На главной»: выбор объектов для блока «Идеи для вашего отдыха» — от нуля до трёх существующих объектов
 * каталога, порядок и «убрать с главной». Содержимое объектов правится на вкладке «Каталог».
 */
export default async function AdminLeisureHomePage() {
  const session = await requireSession();
  if (!session) {
    redirect("/admin/login");
  }

  return <LeisureHomeScreen state={getHomeLeisureAdminState()} />;
}
