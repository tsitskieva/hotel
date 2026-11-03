import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { siteConfig } from "@/config/site.config";
import { DocumentView } from "@/components/documents/DocumentView";
import { Footer } from "@/components/landing/Footer";
import { Breadcrumbs } from "@/components/layout/Breadcrumbs";
import { DOCUMENT_FILE_NAME } from "@/lib/documentFile";
import { documentBreadcrumbs, getPublicDocuments, getPublicDocumentView, legacyPdfTarget } from "@/lib/siteDocuments";
import "@/app/document-print.css";

/**
 * Страница документа (`/documents/<slug>`). Текст и название — из действующей редакции в базе, значения полей — из реквизитов и контактов.
 * Нет действующей редакции, документ пуст или скрыт — 404. Собирается на каждый запрос: всё это владелец меняет в админке.
 *
 * Этот же адрес принимает прежний `/documents/<id>.pdf` старых PDF и перенаправляет на документ: файлов там больше нет.
 */

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  const view = getPublicDocumentView(slug);
  if (!view) return {};
  return { title: `${view.title} — ${siteConfig.business.name}`, ...(view.summary ? { description: view.summary } : {}) };
}

export default async function DocumentPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const legacy = DOCUMENT_FILE_NAME.exec(slug);
  if (legacy) {
    const target = legacyPdfTarget(legacy[1]);
    if (!target) notFound();
    redirect(target);
  }

  const view = getPublicDocumentView(slug);
  if (!view) notFound();
  const others = getPublicDocuments().filter((doc) => doc.id !== view.id);

  return (
    <>
      <main className="px-6 md:px-12 pt-10 md:pt-14 pb-20 md:pb-28">
        <div className="max-w-[var(--container-width)] mx-auto">
          <div data-print-hide>
            <Breadcrumbs items={documentBreadcrumbs(view.title)} />
          </div>
          <DocumentView view={view} others={others} />
        </div>
      </main>
      <Footer />
    </>
  );
}
