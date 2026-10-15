import { CoverImage } from "@/components/layout/CoverImage";
import { Button } from "@/components/ui/Button";
import { CopyRequisites } from "@/components/guests/CopyRequisites";
import { GuestIcon } from "@/components/guests/GuestIcons";
import { GuestsAccordion } from "@/components/guests/GuestsAccordion";
import { documentDownloadHref, formatDocumentSize } from "@/lib/documentFile";
import type { ReactNode } from "react";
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

function SectionHeading({ domId, title, description, action }: { domId: string; title: string; description?: string; action?: ReactNode }) {
  return (
    <div className={`mb-4 md:mb-5 ${action ? "flex flex-col gap-3 md:flex-row md:items-end md:justify-between" : ""}`}>
      <div className="min-w-0">
        <h2 id={`${domId}-heading`} className="text-2xl font-semibold leading-tight md:text-3xl">
          {title}
        </h2>
        {description && <p className="mt-1.5 text-sm text-foreground/70 md:text-base">{description}</p>}
      </div>
      {action}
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
                <Button href={section.fullRules.href} target="_blank" rel="noopener noreferrer">
                  {section.fullRules.label}
                  <GuestIcon name="arrow" className="h-4 w-4" />
                  <span className="sr-only"> (PDF, откроется в новой вкладке)</span>
                </Button>
              </div>
            )}
          </div>
        </div>
      </section>
    );
  }

  if (section.kind === "requisites") {
    return (
      <section id={section.domId} aria-labelledby={`${section.domId}-heading`} className={wrap}>
        <SectionHeading
          domId={section.domId}
          title={section.title}
          description={section.description}
          action={<CopyRequisites text={section.copyText} label={section.copyLabel} copiedText={section.copiedText} failedText={section.failedText} />}
        />
        {/* Две равные колонки на desktop, одна под другой на телефоне; единственная группа занимает всю ширину (пустой колонки нет) */}
        <div className={`grid gap-3 md:gap-4 ${section.groups.length > 1 ? "md:grid-cols-2" : ""}`}>
          {section.groups.map((group, index) => (
            <div key={group.heading} role="group" aria-labelledby={`${section.domId}-group-${index}`} className="min-w-0 rounded-2xl border border-foreground/10 bg-card p-4">
              {/* font-sans на дочернем span: глобальное правило h1–h4 (serif) перебивает класс на самом заголовке */}
              <h3 id={`${section.domId}-group-${index}`} className="mb-2.5">
                <span className="font-sans text-sm font-semibold text-foreground/70">{group.heading}</span>
              </h3>
              <dl className="grid gap-x-4 gap-y-1 sm:grid-cols-[minmax(0,8.5rem)_minmax(0,1fr)] sm:gap-y-1.5">
                {group.rows.map((row) => (
                  <div key={row.label} className="contents">
                    <dt className="text-sm leading-snug text-foreground/60 sm:pt-px">{row.label}</dt>
                    {/* Длинный адрес и номера счетов переносятся где угодно, но не обрезаются и не растягивают карточку */}
                    <dd className="mb-1.5 min-w-0 text-[0.95rem] font-medium leading-snug tabular-nums [overflow-wrap:anywhere] sm:mb-0">{row.value}</dd>
                  </div>
                ))}
              </dl>
            </div>
          ))}
        </div>
      </section>
    );
  }

  return (
    <section id={section.domId} aria-labelledby={`${section.domId}-heading`} className={wrap}>
      <SectionHeading domId={section.domId} title={section.title} description={section.description} />
      <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {section.documents.map((doc) => (
          <li key={doc.id} className="min-w-0">
            {/* Два независимых действия, ни одна ссылка не вложена в другую: основная область — просмотр PDF в браузере
                (новая вкладка), маленькая кнопка справа — явное скачивание (тот же адрес, режим attachment) */}
            <div className="flex h-full min-w-0 items-stretch rounded-xl border border-foreground/10 bg-card transition-colors hover:bg-accent-soft/30">
              <a
                href={doc.href}
                target="_blank"
                rel="noopener noreferrer"
                className="flex min-w-0 flex-1 items-start gap-3 rounded-l-xl p-4 pr-2
                  focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent"
              >
                <GuestIcon name="file" className="mt-0.5 h-5 w-5 text-accent" />
                <span className="min-w-0 flex-1">
                  <span className="block break-words text-[0.95rem] font-medium leading-snug">
                    {doc.title}
                    <span className="sr-only"> (PDF, откроется в новой вкладке)</span>
                  </span>
                  {/* Размер — фактический, из файла в базе (bytes), а не примерный */}
                  <span className="mt-1 block text-xs text-foreground/60">PDF · {formatDocumentSize(doc.bytes)}</span>
                </span>
              </a>
              <a
                href={documentDownloadHref(doc.href)}
                download
                className="m-2 flex h-9 w-9 shrink-0 items-center justify-center self-start rounded-lg text-foreground/70 transition-colors hover:bg-accent-soft hover:text-accent-deep
                  focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
              >
                <GuestIcon name="download" className="h-5 w-5" />
                <span className="sr-only">
                  {section.downloadLabel}: {doc.title} (PDF, {formatDocumentSize(doc.bytes)})
                </span>
              </a>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
