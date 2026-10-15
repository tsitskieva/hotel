import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { siteConfig } from "@/config/site.config";
import { Footer } from "@/components/landing/Footer";
import { Breadcrumbs } from "@/components/layout/Breadcrumbs";
import { legalGroups, type LegalRow } from "@/lib/legal";
import { getLegalDetails } from "@/lib/legalDetails";

/**
 * Реквизиты и сведения об исполнителе.
 *
 * Справочная страница, а не продающая: одна колонка, подписи и значения, никаких акцентов
 * и карточек. Всё содержание приходит из базы (getLegalDetails, lib/legalDetails.ts) через lib/legal.ts — страница
 * не решает, что показывать, и поэтому не умеет показать пустую строку.
 *
 * Реквизитов нет (не указаны или очищены владельцем) — страницы нет: показывать реквизиты отеля, которых не дали,
 * нечем, а каркас с подписями без значений хуже отсутствия страницы.
 */

const PAGE_TITLE = "Реквизиты";

export const metadata: Metadata = {
  title: `${PAGE_TITLE} — ${siteConfig.business.name}`,
  description: `Сведения об исполнителе услуг: ${siteConfig.business.name}.`,
};

/** Значение строки: ссылка там, где по ней есть куда перейти, иначе обычный текст. */
function RowValue({ row }: { row: LegalRow }) {
  if (!row.href) return <>{row.value}</>;

  return (
    <a
      href={row.href}
      {...(row.external ? { target: "_blank", rel: "noopener noreferrer" } : {})}
      className="underline underline-offset-4 decoration-foreground/30 hover:decoration-foreground
        transition-colors rounded-sm focus-visible:outline-2 focus-visible:outline-offset-2
        focus-visible:outline-accent-deep"
    >
      {row.value}
      {row.external && <span className="sr-only"> (откроется в новой вкладке)</span>}
    </a>
  );
}

export default function LegalDetailsPage() {
  const legal = getLegalDetails();
  if (!legal) notFound();

  const groups = legalGroups(legal);

  return (
    <>
      <main className="px-6 md:px-12 pt-10 md:pt-14 pb-20 md:pb-28">
        <div className="max-w-[var(--container-width)] mx-auto">
          <Breadcrumbs items={[{ label: "Главная", href: "/" }, { label: PAGE_TITLE }]} />

          <div className="mt-10 md:mt-14 max-w-[48rem]">
            <h1 className="text-3xl md:text-4xl font-semibold leading-[1.15] text-balance">
              {PAGE_TITLE}
            </h1>
            <p className="mt-4 text-base opacity-70 leading-relaxed">
              Сведения об организации, оказывающей услуги размещения.
            </p>

            {groups.map((group) => (
              <section key={group.heading} className="mt-10 md:mt-12">
                <h2 className="text-xl font-semibold">{group.heading}</h2>
                <dl className="mt-4 border-t border-foreground/10">
                  {group.rows.map((row) => (
                    <div
                      key={row.label}
                      /* На узком экране подпись над значением, с sm — колонкой слева.
                         min-w-0 + break-words: длинная почта и адрес переносятся, а не
                         растягивают строку за край. */
                      className="grid gap-1 border-b border-foreground/10 py-4
                        sm:grid-cols-[minmax(0,17rem)_minmax(0,1fr)] sm:gap-6"
                    >
                      <dt className="text-sm opacity-70 min-w-0">{row.label}</dt>
                      <dd className="min-w-0 break-words">
                        <RowValue row={row} />
                      </dd>
                    </div>
                  ))}
                </dl>
              </section>
            ))}
          </div>
        </div>
      </main>
      <Footer />
    </>
  );
}
