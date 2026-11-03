import Link from "next/link";
import { GuestIcon } from "@/components/guests/GuestIcons";
import { PrintButton } from "@/components/documents/PrintButton";
import { Button } from "@/components/ui/Button";
import { documentOutline, type DocumentOutlineItem, type ResolvedBlock, type ResolvedSpan } from "@/lib/documentBody";
import { documentDownloadHref } from "@/lib/documentFile";
import { documentPdfHref } from "@/lib/documentPaths";
import type { DocumentPageView, PublicDocumentListItem } from "@/lib/siteDocuments";

/**
 * Страница документа. Порядок в разметке один на все ширины: заголовок → действия и оглавление → текст → «Другие документы», поэтому порядок
 * чтения и Tab совпадает с видимым. От 1024 px действия и оглавление — закреплённая колонка справа, ниже — сразу под заголовком (оглавление
 * свёрнуто). Текст приходит готовым (resolveBody) — тот же, что и в PDF. На печати только документ (app/document-print.css).
 *
 * Ряд `1fr` у сетки забирает лишнюю высоту колонки: без него длинная колонка раздвигала бы строки текста слева.
 */

const linkClass =
  "underline underline-offset-4 decoration-foreground/30 hover:decoration-foreground transition-colors rounded-sm " +
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-deep";

function Spans({ spans }: { spans: ResolvedSpan[] }) {
  return (
    <>
      {spans.map((span, index) => {
        const text = span.bold ? <strong className="font-semibold">{span.text}</strong> : span.text;
        return span.href ? (
          <a key={index} href={span.href} className={linkClass}>
            {text}
          </a>
        ) : (
          <span key={index}>{text}</span>
        );
      })}
    </>
  );
}

/** Запас над заголовком при переходе из оглавления: шапку учитывает глобальный `scroll-padding-top` */
const headingAnchorClass = "scroll-mt-4 hyphens-auto break-words";

function Block({ block, anchorId }: { block: ResolvedBlock; anchorId?: string }) {
  if (block.kind === "h2") {
    return (
      <h2 id={anchorId} className={`${headingAnchorClass} mt-10 text-xl font-semibold first:mt-0 md:mt-12`}>
        <Spans spans={block.spans} />
      </h2>
    );
  }
  if (block.kind === "h3") {
    return (
      <h3 id={anchorId} className={`${headingAnchorClass} mt-6 text-base font-semibold first:mt-0`}>
        <Spans spans={block.spans} />
      </h3>
    );
  }
  if (block.kind === "p") {
    return (
      <p className="mt-4 break-words first:mt-0">
        <Spans spans={block.spans} />
      </p>
    );
  }
  return (
    <ul className="mt-3 list-disc space-y-2 pl-5">
      {block.items.map((item, index) => (
        <li key={index} className="break-words">
          <Spans spans={item} />
        </li>
      ))}
    </ul>
  );
}

function OutlineList({ items }: { items: DocumentOutlineItem[] }) {
  return (
    <ul className="space-y-2 text-sm leading-snug">
      {items.map((item) => (
        <li key={item.id} className={item.level === 3 ? "pl-3" : ""}>
          <a
            href={`#${item.id}`}
            className={`block break-words rounded-sm transition-colors hover:text-accent-deep focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-deep ${item.level === 3 ? "text-foreground/70" : "text-foreground/80"}`}
          >
            {item.title}
          </a>
        </li>
      ))}
    </ul>
  );
}

export function DocumentView({
  view,
  others,
  pdfHref,
  caption,
}: {
  view: DocumentPageView;
  others: PublicDocumentListItem[];
  /** Адрес PDF; у предпросмотра — админская ручка */
  pdfHref?: string;
  /** Подпись предпросмотра над страницей */
  caption?: string;
}) {
  const pdf = pdfHref ?? (view.slug ? documentPdfHref(view.slug) : null);
  const outline = documentOutline(view.blocks);
  const anchors = new Map(outline.map((item) => [item.blockIndex, item.id]));
  const hasOutline = outline.length >= 2;
  return (
    <div data-print-root className="mt-10 grid grid-cols-1 md:mt-14 lg:grid-cols-[minmax(0,48rem)_17rem] lg:grid-rows-[auto_auto_1fr] lg:justify-between lg:gap-x-12">
      <div className="min-w-0 lg:col-start-1 lg:row-start-1">
        {caption && (
          <p role="note" className="mb-6 rounded-2xl border border-foreground/15 bg-card p-4 text-sm font-medium leading-relaxed md:p-5">
            {caption}
          </p>
        )}
        {view.demo && <p className="mb-4 inline-block rounded-full bg-accent-soft px-3 py-1 text-sm font-medium">{view.demo.plaque}</p>}
        <h1 className="text-3xl md:text-4xl font-semibold leading-[1.15] text-balance hyphens-auto break-words">{view.title}</h1>
        {view.editionLine && (
          <p data-print-show className="mt-4 hidden text-base opacity-70">
            {view.editionLine}
          </p>
        )}
      </div>

      <aside
        aria-label="Действия с документом"
        data-print-hide
        className="mt-5 min-w-0 lg:sticky lg:top-[calc(var(--header-height)+1rem)] lg:col-start-2 lg:row-span-3 lg:row-start-1 lg:mt-0 lg:flex lg:max-h-[calc(100dvh-var(--header-height)-2rem)] lg:flex-col lg:self-start"
      >
        <div className="flex shrink-0 flex-col gap-3 md:flex-row lg:flex-col">
          {pdf && (
            <Button href={documentDownloadHref(pdf)} className="w-full gap-2 md:w-auto lg:w-full">
              <GuestIcon name="download" className="h-5 w-5" />
              Скачать PDF
            </Button>
          )}
          {/* Обёртка: `hidden` не перекрывает `inline-flex` у кнопки. На телефоне печати нет */}
          <div className="hidden md:block lg:w-full">
            <PrintButton />
          </div>
        </div>
        {view.editionLine && <p className="mt-4 shrink-0 text-sm text-foreground/70">{view.editionLine}</p>}

        {hasOutline && (
          <>
            <details className="group mt-4 rounded-xl border border-foreground/10 bg-card lg:hidden">
              <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 rounded-xl px-4 py-2.5 text-base font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent [&::-webkit-details-marker]:hidden">
                Содержание
                <GuestIcon name="chevron" className="h-5 w-5 transition-transform group-open:rotate-180 motion-reduce:transition-none" />
              </summary>
              <div className="border-t border-foreground/10 px-4 py-3">
                <OutlineList items={outline} />
              </div>
            </details>
            <nav aria-labelledby="document-outline" className="mt-6 hidden min-h-0 border-t border-foreground/10 pt-5 lg:flex lg:flex-col">
              <h2 id="document-outline" className="shrink-0 text-sm font-semibold">
                Содержание
              </h2>
              {/* Поля под обводку фокуса: иначе край прокрутки её обрезает */}
              <div className="mt-2 -mx-1 min-h-0 overflow-y-auto p-1">
                <OutlineList items={outline} />
              </div>
            </nav>
          </>
        )}
      </aside>

      <div className="min-w-0 lg:col-start-1 lg:row-start-2">
        {view.demo?.notice && (
          <p role="note" className="mt-6 rounded-2xl border border-foreground/15 bg-accent-soft/45 p-4 text-sm leading-relaxed md:p-5">
            {view.demo.notice}
          </p>
        )}

        <div className="mt-10 text-base leading-relaxed md:mt-12">
          {view.blocks.map((block, index) => (
            <Block key={index} block={block} anchorId={anchors.get(index)} />
          ))}
        </div>
      </div>

      {others.length > 0 && (
        <nav aria-labelledby="other-documents" data-print-hide className="mt-14 min-w-0 border-t border-foreground/10 pt-8 lg:col-start-1 lg:row-start-3">
          <h2 id="other-documents" className="text-xl font-semibold">
            Другие документы
          </h2>
          <ul className="mt-4 space-y-2 text-base">
            {others.map((doc) => (
              <li key={doc.id} className="break-words">
                <Link href={doc.href} className={linkClass}>
                  {doc.title}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
      )}
    </div>
  );
}
