import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { siteConfig } from "@/config/site.config";
import { Footer } from "@/components/landing/Footer";
import { ExpandedServiceView } from "@/components/services/ExpandedServicePage";
import { getExpandedServicePage } from "@/lib/expandedServices";
import { contentLinkHref } from "@/lib/sitePages";

// Содержимое ведёт владелец в админке — страница собирается на каждый запрос, списка адресов в сборке нет
export const dynamic = "force-dynamic";

/** Описание для поисковиков и превью — вводный текст первого экрана, коротко */
function description(intro: string): string {
  const flat = intro.replace(/\s+/g, " ").trim();
  return flat.length <= 160 ? flat : `${flat.slice(0, 157).replace(/\s+\S*$/, "")}…`;
}

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  // Скрытая, неготовая или чужая услуга — заголовок «не найдено», без её названия
  const page = getExpandedServicePage(slug);
  const missing = siteConfig.notFound.service?.title ?? siteConfig.notFound.page.title;
  return page
    ? { title: `${page.title} — ${siteConfig.business.name}`, description: description(page.intro) }
    : { title: `${missing} — ${siteConfig.business.name}` };
}

/**
 * Страница расширенной услуги (C8): /services/<slug>. Показывается, только если услуга показана на
 * сайте, расширенная и готова (lib/expandedServices.ts) — те же правила, что у её промо на странице
 * «Услуги». Иначе — «не найдено», ничего из черновика не раскрывается.
 */
export default async function ExpandedServiceRoute({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const page = getExpandedServicePage(slug);
  if (!page) notFound();

  const services = siteConfig.servicesPage;
  const contactHref = contentLinkHref(services?.popup.contactHref ?? "/contacts");
  return (
    <>
      <main className="pb-12 md:pb-16">
        <ExpandedServiceView
          page={page}
          servicesTitle={services?.meta.title ?? "Услуги отеля"}
          // Кнопка связи — та же, что в окне подробностей услуг (C6): единая страница контактов отеля
          contact={contactHref ? { label: services?.popup.contactLabel ?? "Связаться с отелем", href: contactHref } : null}
        />
      </main>
      <Footer />
    </>
  );
}
