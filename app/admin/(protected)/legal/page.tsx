import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { DocumentsManager } from "@/components/admin/legal/DocumentsManager";
import { LegalDetailsEditor } from "@/components/admin/legal/LegalDetailsEditor";
import { requireSession } from "@/lib/auth/requireSession";
import { documentView } from "@/lib/documentApi";
import { getAllDocuments } from "@/lib/documents";
import { getLegalDetailsForAdmin } from "@/lib/legalDetails";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Реквизиты и документы" };

export default async function AdminLegalPage() {
  const session = await requireSession();
  if (!session) {
    redirect("/admin/login");
  }

  const { legal, version } = getLegalDetailsForAdmin();
  const documents = getAllDocuments().map(documentView);

  return (
    <div className="flex flex-col gap-8">
      <div>
        <h1 className="text-3xl font-semibold">Реквизиты и документы</h1>
        <p className="mt-1 max-w-3xl text-sm opacity-60">
          Реквизиты организации показываются в подвале сайта, на странице «Реквизиты» и на странице «Гостям». PDF-документы
          — на странице «Гостям». Остальное содержимое страницы «Гостям» ведёт студия.
        </p>
      </div>

      <LegalDetailsEditor legal={legal} version={version} />
      <DocumentsManager documents={documents} />
    </div>
  );
}
