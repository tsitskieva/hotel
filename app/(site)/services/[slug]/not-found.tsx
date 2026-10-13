import type { Metadata } from "next";
import { siteConfig } from "@/config/site.config";
import { Footer } from "@/components/landing/Footer";
import { NotFoundScreen } from "@/components/layout/NotFoundScreen";

const texts = siteConfig.notFound.service;

// Заголовок вкладки задаёт эта страница: когда страница услуги бросает notFound(), Next берёт метаданные отсюда
export const metadata: Metadata = {
  title: `${texts?.title ?? siteConfig.notFound.page.title} — ${siteConfig.business.name}`,
};

/**
 * Страницы услуги нет: адреса нет, услуга скрыта, не расширенная или не готова (C8). Для гостя все
 * случаи одинаковы — причина одной фразой и путь ко всем услугам.
 */
export default function ServiceNotFound() {
  return (
    <>
      <NotFoundScreen
        heading={texts?.heading ?? siteConfig.notFound.page.heading}
        body={texts?.body ?? siteConfig.notFound.page.body}
        actions={[{ label: texts?.servicesAction ?? "Все услуги", href: "/services" }]}
      />
      <Footer />
    </>
  );
}
