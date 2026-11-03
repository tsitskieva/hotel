import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { DocumentView } from "@/components/documents/DocumentView";
import { Footer } from "@/components/landing/Footer";
import { Breadcrumbs } from "@/components/layout/Breadcrumbs";
import { requireSession } from "@/lib/auth/requireSession";
import { documentBreadcrumbs, getDocumentPreview, getPublicDocuments } from "@/lib/siteDocuments";
import "@/app/document-print.css";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Предпросмотр документа", robots: { index: false, follow: false } };

/**
 * Предпросмотр: черновик или старая редакция так, как их увидит гость (`?edition=<номер>`). В разметке сайта, поэтому не в /admin; только
 * под сессией. Этап 3 откроет здесь редакцию, с которой согласился гость.
 */
export default async function DocumentPreviewPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ edition?: string }> }) {
  if (!(await requireSession())) redirect("/admin/login");
  const { id } = await params;
  const { edition: editionParam } = await searchParams;
  if (editionParam !== undefined && !/^\d{1,9}$/.test(editionParam)) notFound();
  const edition = editionParam === undefined ? undefined : Number(editionParam);
  const preview = getDocumentPreview(id, edition);
  if (!preview) notFound();
  const others = getPublicDocuments().filter((doc) => doc.id !== id);
  const caption = preview.missing.length > 0 ? `${preview.caption} Не заполнено: ${preview.missing.join(", ")}.` : preview.caption;
  const pdfHref = `/api/admin/legal-documents/${id}/pdf${edition === undefined ? "" : `?edition=${edition}`}`;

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
