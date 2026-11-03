import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { DocumentView } from "@/components/documents/DocumentView";
import { Footer } from "@/components/landing/Footer";
import { Breadcrumbs } from "@/components/layout/Breadcrumbs";
import { requireSession } from "@/lib/auth/requireSession";
import { documentBreadcrumbs, getAcceptedDocumentPreview, getDocumentPreview, getPublicDocuments } from "@/lib/siteDocuments";
import "@/app/document-print.css";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Предпросмотр документа", robots: { index: false, follow: false } };

/**
 * Предпросмотр: черновик или старая редакция так, как их увидит гость (`?edition=<номер>`), либо редакция, с которой согласился гость по
 * заявке, с теми значениями полей (`?acceptance=<номер заявки>`). В разметке сайта, поэтому не в /admin; только под сессией.
 */
export default async function DocumentPreviewPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ edition?: string; acceptance?: string }> }) {
  if (!(await requireSession())) redirect("/admin/login");
  const { id } = await params;
  const { edition: editionParam, acceptance } = await searchParams;
  if ([editionParam, acceptance].some((param) => param !== undefined && !/^\d{1,9}$/.test(param))) notFound();
  const edition = editionParam === undefined ? undefined : Number(editionParam);
  const preview = acceptance === undefined ? getDocumentPreview(id, edition) : getAcceptedDocumentPreview(id, Number(acceptance));
  if (!preview) notFound();
  const others = getPublicDocuments().filter((doc) => doc.id !== id);
  const caption = preview.missing.length > 0 ? `${preview.caption} Не заполнено: ${preview.missing.join(", ")}.` : preview.caption;
  const pdfQuery = acceptance === undefined ? (edition === undefined ? "" : `?edition=${edition}`) : `?acceptance=${acceptance}`;
  const pdfHref = `/api/admin/legal-documents/${id}/pdf${pdfQuery}`;

  return (
    <>
      <main className="px-6 md:px-12 pt-10 md:pt-14 pb-20 md:pb-28">
        <div className="max-w-[var(--container-width)] mx-auto">
          <div data-print-hide>
            <Breadcrumbs items={documentBreadcrumbs(preview.view.title)} />
          </div>
          <DocumentView view={preview.view} others={others} pdfHref={pdfHref} caption={caption} />
        </div>
      </main>
      <Footer />
    </>
  );
}
