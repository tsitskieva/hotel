import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { siteConfig } from "@/config/site.config";
import { Footer } from "@/components/landing/Footer";
import { Breadcrumbs } from "@/components/layout/Breadcrumbs";
import { LegalDocumentView } from "@/components/legal/LegalDocumentView";
import { getHotelContacts } from "@/lib/hotelContacts";
import { findLegalDocument, type LegalTextContext } from "@/lib/legalDocuments";
import { formatPostalAddress, legalName } from "@/lib/legal";
import { getLegalDetails } from "@/lib/legalDetails";

/**
 * Проекты документов: условия бронирования, правила проживания, политика, согласие, cookies (`/legal/<slug>`).
 * Тексты — config/legal-documents.config.ts; адрес, телефон, почта и исполнитель берутся из общих источников
 * (контакты отеля и реквизиты в базе), своих копий этих значений у страницы нет.
 *
 * `/legal/details` — отдельная статическая страница и приоритетнее этого маршрута; неизвестный адрес — 404.
 * Страница собирается на каждый запрос, как `/info/*`: в подвале контакты, которые владелец меняет в админке.
 */

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  const document = findLegalDocument(slug);
  if (!document) return {};
  return { title: `${document.title} — ${siteConfig.business.name}` };
}

export default async function LegalDocumentPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const document = findLegalDocument(slug);
  if (!document) notFound();

  const contacts = getHotelContacts();
  const legal = getLegalDetails();
  // Нет значения в общем источнике — видимое пустое поле, а не подстановка из конфига или догадка
  const context: LegalTextContext = {
    executor: legal ? legalName(legal) : "[исполнитель не указан]",
    address: formatPostalAddress(contacts.address) || "[адрес не указан]",
    phone: contacts.phone.trim() || "[телефон не указан]",
    email: contacts.email.trim() || "[email не указан]",
  };

  return (
    <>
      <main className="px-6 md:px-12 pt-10 md:pt-14 pb-20 md:pb-28">
        <div className="max-w-[var(--container-width)] mx-auto">
          <Breadcrumbs items={[{ label: "Главная", href: "/" }, { label: document.shortTitle }]} />
          <LegalDocumentView document={document} context={context} />
        </div>
      </main>
      <Footer />
    </>
  );
}
