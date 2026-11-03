import { notFound, redirect } from "next/navigation";
import { SYSTEM_DOCUMENTS, documentHref } from "@/lib/documentPaths";

/**
 * Прежние адреса документов `/legal/<slug>`: документы переехали на `/documents/<slug>`, адрес системного документа тот же. Неизвестный — 404.
 * `/legal/details` — отдельная страница и приоритетнее этого маршрута.
 */
export const dynamic = "force-dynamic";

export default async function LegacyLegalDocumentPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const document = SYSTEM_DOCUMENTS.find((doc) => doc.slug === slug);
  if (!document) notFound();
  redirect(documentHref(document.slug));
}
