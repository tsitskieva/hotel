import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { LeisureCatalogScreen } from "@/components/admin/leisure/LeisureCatalogScreen";
import { requireSession } from "@/lib/auth/requireSession";
import { getLeisureCatalogAdminState } from "@/lib/leisureAdmin";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Чем заняться" };

/** «Чем заняться» → «Каталог»: объекты страницы /things-to-do, порядок, создание и удаление; содержимое — в редакторе объекта */
export default async function AdminLeisurePage() {
  const session = await requireSession();
  if (!session) {
    redirect("/admin/login");
  }

  return <LeisureCatalogScreen state={getLeisureCatalogAdminState()} />;
}
