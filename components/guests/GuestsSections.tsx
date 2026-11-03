import Link from "next/link";
import { CoverImage } from "@/components/layout/CoverImage";
import { Button } from "@/components/ui/Button";
import { GuestIcon } from "@/components/guests/GuestIcons";
import { GuestsAccordion } from "@/components/guests/GuestsAccordion";
import { RequisitesBlock } from "@/components/layout/RequisitesBlock";
import { ToastProvider } from "@/components/ui/Toast";
import type { ResolvedSection } from "@/lib/guestsPage";

/**
 * Секции страницы «Гостям» по готовому разбору (lib/guestsPage.ts). Сюда доходят только непустые секции:
 * проверять «а есть ли что показать» компонентам не нужно, поэтому пустых заголовков, якорей и ссылок
 * они не создают. Отступ у секции только сверху — соседние смыкаются без двойных зазоров; ритм страницы
 * плотнее прежнего и действует только здесь (глобальные отступы других страниц не затронуты).
 *
 * `scroll-mt-*` — запас над секцией при переходе по якорю: глобальный `scroll-padding-top` ставит секцию
 * вплотную под шапку, а с запасом заголовок видно целиком, а не прижатым к её краю.
 */

function SectionHeading({ domId, title, description }: { domId: string; title: string; description?: string }) {
  return (
    <div className="mb-4 md:mb-5">
      <div className="min-w-0">
        <h2 id={`${domId}-heading`} className="text-2xl font-semibold leading-tight md:text-3xl">
          {title}
        </h2>
        {description && <p className="mt-1.5 text-sm text-foreground/70 md:text-base">{description}</p>}
      </div>
    </div>
  );
}

export function GuestsSection({ section }: { section: ResolvedSection }) {
  const wrap = "mt-8 scroll-mt-4 md:mt-11 md:scroll-mt-6";

  if (section.kind === "facts") {
    return (
      <section id={section.domId} aria-labelledby={`${section.domId}-heading`} className="mt-6 md:mt-8">
        <h2 id={`${section.domId}-heading`} className="sr-only">
          {section.title}
        </h2>
        <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4 lg:gap-4">
          {section.items.map((item) => (
            <li key={item.id} className="flex min-w-0 items-start gap-4 rounded-2xl border border-foreground/10 bg-card p-4 lg:flex-col lg:gap-3 lg:p-5">
              <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-accent-soft text-accent-deep lg:h-12 lg:w-12">
                <GuestIcon name={item.icon} className="h-5 w-5" />
              </span>
              <div className="min-w-0">
                <p className="break-words text-[0.95rem] font-semibold leading-snug">{item.title}</p>
                <div className="mt-1 text-sm leading-relaxed text-foreground/70">
                  {item.lines.map((line, index) => (
                    <p key={index} className="break-words">
                      {line}
                    </p>
                  ))}
                </div>
              </div>
            </li>
          ))}
        </ul>
      </section>
    );
  }

  if (section.kind === "accordion") {
    return (
      <section id={section.domId} aria-labelledby={`${section.domId}-heading`} className={wrap}>
        <SectionHeading domId={section.domId} title={section.title} description={section.description} />
        <GuestsAccordion items={section.items} />
      </section>
    );
  }

  if (section.kind === "rules") {
    return (
      <section id={section.domId} aria-labelledby={`${section.domId}-heading`} className={wrap}>
        <SectionHeading domId={section.domId} title={section.title} description={section.description} />
        {/* Высоту строки задаёт содержимое справа (правила и кнопка): фото заполняет её, не раздувая секцию. На узком экране — по порядку: фото, правила */}
        <div className={`grid gap-4 ${section.image ? "lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)] lg:items-stretch" : ""}`}>
          {section.image && (
            <div className="relative aspect-[3/1] overflow-hidden rounded-2xl lg:aspect-auto lg:min-h-[10rem]">
              <CoverImage image={section.image} sizes="(min-width: 1024px) 560px, 100vw" />
            </div>
          )}
          <div className="flex min-w-0 flex-col gap-4 rounded-2xl border border-foreground/10 bg-card p-4 md:p-5">
            {section.points.length > 0 && (
              <ul className="flex flex-col gap-2.5">
                {section.points.map((point) => (
                  <li key={point.id} className="flex items-start gap-3 text-[0.95rem] leading-relaxed">
                    <GuestIcon name="check" className="mt-1 h-4 w-4 text-accent-deep" />
                    <span className="min-w-0 break-words">{point.text}</span>
                  </li>
                ))}
              </ul>
            )}
            {section.fullRules && (
              <div>
                <Button href={section.fullRules.href}>
                  {section.fullRules.label}
                  <GuestIcon name="arrow" className="h-4 w-4" />
                </Button>
              </div>
            )}
          </div>
        </div>
      </section>
    );
  }

  if (section.kind === "requisites") {
    // Общий блок с /contacts; якорь секции (`requisites`) и заголовок — как у остальных секций страницы.
    // Уведомление «Реквизиты скопированы» — общий ToastProvider, как на /contacts; здесь он нужен только этому блоку
    return (
      <ToastProvider>
        <RequisitesBlock
          view={section.view}
          sectionId={section.domId}
          headingId={`${section.domId}-heading`}
          className={wrap}
          headingClassName="text-2xl font-semibold leading-tight md:text-3xl"
        />
      </ToastProvider>
    );
  }

  return (
    <section id={section.domId} aria-labelledby={`${section.domId}-heading`} className={wrap}>
      <SectionHeading domId={section.domId} title={section.title} description={section.description} />
      <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {section.documents.map((doc) => (
          <li key={doc.id} className="min-w-0">
            {/* Вся карточка — ссылка на страницу документа; скачивание PDF — на самой странице */}
            <Link
              href={doc.href}
              className="group flex h-full min-w-0 flex-col rounded-xl border border-foreground/10 bg-card p-4 transition-colors hover:bg-accent-soft/30
                focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent md:p-5"
            >
              <span className="hyphens-auto break-words text-[0.95rem] font-semibold leading-snug md:text-base">{doc.title}</span>
              {doc.summary && <span className="mt-1.5 break-words text-sm leading-relaxed text-foreground/70">{doc.summary}</span>}
              <span className="mt-auto flex items-center justify-between gap-3 pt-3 text-sm text-foreground/70">
                <span className="min-w-0">{doc.editionLine}</span>
                <GuestIcon name="arrow" className="h-4 w-4 text-accent-deep transition-transform group-hover:translate-x-0.5 motion-reduce:transition-none" />
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
