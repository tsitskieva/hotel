import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { siteConfig } from "@/config/site.config";
import { Footer } from "@/components/landing/Footer";
import { Breadcrumbs } from "@/components/layout/Breadcrumbs";
import { Button } from "@/components/ui/Button";
import { findDemoStubPage } from "@/lib/links";
import { documentHref, systemDocumentForStub } from "@/lib/documentPaths";

/**
 * Раздел, который есть в структуре сайта, но ещё без материалов отеля.
 *
 * Заголовок берётся из источника перехода, а не общий: гость, кликнувший «Политику
 * обработки данных», должен увидеть именно её название — иначе он не поймёт, куда попал.
 * Текст обращён к владельцу отеля, который смотрит демо, и говорит не про недоделку,
 * а про готовый каркас, ждущий данные.
 *
 * Адреса, на которые теперь есть документ (`/documents/<slug>`, lib/documentPaths.ts), перенаправляются на него при любом положении
 * выключателя: старые ссылки не ведут на пустой каркас. Остальные заглушки — прежние.
 *
 * Выключатель demoStubs.enabled выключен — страниц нет вовсе: любой адрес раздела получает 404
 * (findDemoStubPage ищет только среди включённых заглушек).
 *
 * Собирается на каждый запрос, как почти весь сайт, а не заранее: в шапке и подвале контакты отеля,
 * которые владелец меняет в админке. Заранее собранную страницу с `dynamicParams = false` Next
 * после сброса кеша (saveHotelContacts) пересобирает с внутренней ошибкой NoFallbackError в журнале
 * сервера — при каждом сохранении контактов.
 */

export const dynamic = "force-dynamic";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const page = findDemoStubPage(slug);
  if (!page) return {};
  return { title: `${page.title} — ${siteConfig.business.name}` };
}

export default async function InfoStubPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const document = systemDocumentForStub(slug);
  if (document) redirect(documentHref(document.slug));

  const page = findDemoStubPage(slug);
  if (!page) notFound();

  return (
    <>
      <main className="px-6 md:px-12 pt-10 md:pt-14 pb-20 md:pb-28">
        <div className="max-w-[var(--container-width)] mx-auto">
          <Breadcrumbs items={[{ label: "Главная", href: "/" }, { label: page.title }]} />

          <div className="mt-10 md:mt-14 max-w-[36rem]">
            <p className="uppercase tracking-wide text-sm text-accent-deep">{page.kind}</p>
            {/* Заголовок приходит из данных и при реskin бывает любым: «конфиденциальности»
                одним словом на 30px не помещается в 320px экран. hyphens-auto переносит по
                слогам (у документа lang="ru"), break-words страхует, если словаря переносов нет. */}
            <h1 className="mt-4 text-3xl md:text-4xl font-semibold leading-[1.15] text-balance hyphens-auto break-words">
              {page.title}
            </h1>
            <p className="mt-5 text-base md:text-lg opacity-75 leading-relaxed">
              Этот раздел предусмотрен структурой сайта. При запуске сайта он наполняется
              материалами вашего отеля — текстами, фотографиями и документами.
            </p>

            <Button href="/" className="mt-8">
              Вернуться на главную
            </Button>
          </div>
        </div>
      </main>
      <Footer />
    </>
  );
}
