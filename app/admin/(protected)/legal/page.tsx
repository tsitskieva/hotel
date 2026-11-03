import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { BookingFormClosedNotice } from "@/components/admin/legal/BookingFormClosedNotice";
import { DocumentsManager } from "@/components/admin/legal/DocumentsManager";
import { LegalDetailsEditor } from "@/components/admin/legal/LegalDetailsEditor";
import { requireSession } from "@/lib/auth/requireSession";
import { extractPendingLegacyPdfs } from "@/lib/documentLegacyPdf";
import { getLegalDetailsForAdmin } from "@/lib/legalDetails";
import { getAdminDocumentRows } from "@/lib/siteDocuments";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Реквизиты и документы" };

export default async function AdminLegalPage() {
  const session = await requireSession();
  if (!session) {
    redirect("/admin/login");
  }

  // Первый заход после переноса: текст старых PDF уходит в историю редакций (асинхронно, поэтому не при открытии базы)
  await extractPendingLegacyPdfs();
  const { legal, version } = getLegalDetailsForAdmin();
  const documents = getAdminDocumentRows();

  return (
    <div className="flex flex-col gap-8">
      <div>
        <h1 className="text-3xl font-semibold">Реквизиты и документы</h1>
        <p className="mt-1 max-w-3xl text-sm opacity-60">
          Реквизиты организации показываются в подвале сайта и на страницах «Гостям» и «Контакты», а также подставляются в документы. Документы — на странице «Гостям», в
          подвале и у согласий в форме заявки. Остальное содержимое страницы «Гостям» ведёт студия.
        </p>
      </div>

      <BookingFormClosedNotice />
      <LegalDetailsEditor legal={legal} version={version} />
      <DocumentsManager documents={documents} />
    </div>
  );
}
