import { notFound, redirect } from "next/navigation";
import { GUESTS_REQUISITES_HREF, SYSTEM_DOCUMENTS, documentHref } from "@/lib/documentPaths";
import { isSectionPageAvailable } from "@/lib/sitePages";

/**
 * Прежние адреса документов `/legal/<slug>`: документы переехали на `/documents/<slug>`, адрес системного документа тот же. Неизвестный — 404.
 * `/legal/details` — прежняя страница реквизитов: отдельной страницы больше нет, реквизиты — раздел на «Гостям».
 */
export const dynamic = "force-dynamic";

export default async function LegacyLegalDocumentPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  if (slug === "details") {
    if (!isSectionPageAvailable("guests")) notFound();
    redirect(GUESTS_REQUISITES_HREF);
  }
  const document = SYSTEM_DOCUMENTS.find((doc) => doc.slug === slug);
  if (!document) notFound();
  redirect(documentHref(document.slug));
}
