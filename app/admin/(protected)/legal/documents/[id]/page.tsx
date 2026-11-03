import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { DocumentEditor } from "@/components/admin/legal/DocumentEditor";
import { requireSession } from "@/lib/auth/requireSession";
import { extractPendingLegacyPdfs } from "@/lib/documentLegacyPdf";
import { DOCUMENT_ID } from "@/lib/documentFile";
import { getAdminDocumentEditor } from "@/lib/siteDocuments";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Документ" };

export default async function AdminDocumentPage({ params }: { params: Promise<{ id: string }> }) {
  if (!(await requireSession())) redirect("/admin/login");
  const { id } = await params;
  if (!DOCUMENT_ID.test(id)) notFound();
  await extractPendingLegacyPdfs();
  const doc = getAdminDocumentEditor(id);
  if (!doc) notFound();
  return <DocumentEditor doc={doc} />;
}
