import Link from "next/link";
import { documentDownloadHref } from "@/lib/documentFile";
import { documentPdfHref } from "@/lib/documentPaths";
import type { ResolvedBlock, ResolvedSpan } from "@/lib/documentBody";
import type { DocumentPageView, PublicDocumentListItem } from "@/lib/siteDocuments";

/**
 * Страница документа: заголовок, «Редакция от …», плашка демо-режима, текст и список остальных документов. Справочная вёрстка в духе
 * `/legal/details`: одна колонка, без карточек и акцентов. Текст приходит готовым (resolveBody) — тот же, что и в PDF.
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

function Block({ block }: { block: ResolvedBlock }) {
  if (block.kind === "h2") {
    return (
      <h2 className="mt-10 text-xl font-semibold first:mt-0 md:mt-12">
        <Spans spans={block.spans} />
      </h2>
    );
  }
  if (block.kind === "h3") {
    return (
      <h3 className="mt-6 text-base font-semibold first:mt-0">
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
  return (
    <div className="mt-10 md:mt-14 max-w-[48rem]">
      {caption && (
        <p role="note" className="mb-6 rounded-2xl border border-foreground/15 bg-card p-4 text-sm font-medium leading-relaxed md:p-5">
          {caption}
        </p>
      )}
      {view.demo && <p className="mb-4 inline-block rounded-full bg-accent-soft px-3 py-1 text-sm font-medium">{view.demo.plaque}</p>}
      <h1 className="text-3xl md:text-4xl font-semibold leading-[1.15] text-balance hyphens-auto break-words">{view.title}</h1>
      {view.editionLine && <p className="mt-4 text-base opacity-70 leading-relaxed">{view.editionLine}</p>}
      {pdf && (
        <p className="mt-4">
          <a href={documentDownloadHref(pdf)} className={`text-base font-medium ${linkClass}`}>
            Скачать PDF
          </a>
        </p>
      )}

      {view.demo?.notice && (
        <p role="note" className="mt-6 rounded-2xl border border-foreground/15 bg-accent-soft/45 p-4 text-sm leading-relaxed md:p-5">
          {view.demo.notice}
        </p>
      )}

      <div className="mt-10 text-base leading-relaxed md:mt-12">
        {view.blocks.map((block, index) => (
          <Block key={index} block={block} />
        ))}
      </div>

      {others.length > 0 && (
        <nav aria-labelledby="other-documents" className="mt-14 border-t border-foreground/10 pt-8">
          <h2 id="other-documents" className="text-xl font-semibold">
            Другие документы
          </h2>
          <ul className="mt-4 space-y-2 text-base">
            {others.map((doc) => (
              <li key={doc.id}>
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
