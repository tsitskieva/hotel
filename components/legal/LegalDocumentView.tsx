import Link from "next/link";
import {
  LEGAL_DOCUMENTS,
  legalDocumentHref,
  resolveLegalText,
  splitPlaceholders,
  type LegalBlock,
  type LegalDocument,
  type LegalTextContext,
} from "@/lib/legalDocuments";

/**
 * Страница проекта документа: заголовок, строка редакции, заметка о статусе, разделы и список остальных документов.
 * Справочная вёрстка в духе `/legal/details`: одна колонка, без карточек и акцентов. Токены подставляются из общих
 * источников, а незаполненные поля `[…]` выделяются, чтобы проект нельзя было принять за готовый текст.
 */

const linkClass =
  "underline underline-offset-4 decoration-foreground/30 hover:decoration-foreground transition-colors rounded-sm " +
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-deep";

function Text({ text, context }: { text: string; context: LegalTextContext }) {
  return (
    <>
      {splitPlaceholders(resolveLegalText(text, context)).map((part, index) =>
        part.placeholder ? (
          <span key={index} className="rounded bg-accent-soft px-1 text-foreground">
            {part.text}
          </span>
        ) : (
          part.text
        ),
      )}
    </>
  );
}

/**
 * Таблица: на узком экране строки — стопкой с подписью столбца у каждой ячейки, с md — обычная таблица.
 * Роли заданы явно: `display` у элементов таблицы меняется, а смысл для скринридера сохраняется.
 */
function Table({ block, context }: { block: Extract<LegalBlock, { kind: "table" }>; context: LegalTextContext }) {
  return (
    <div role="table" className="mt-5 block border-t border-foreground/10 text-sm leading-relaxed md:table md:w-full">
      <div role="rowgroup" className="sr-only md:not-sr-only md:table-header-group">
        <div role="row" className="md:table-row">
          {block.head.map((cell) => (
            <div key={cell} role="columnheader" className="px-0 py-3 text-left font-semibold md:table-cell md:pr-5">
              {cell}
            </div>
          ))}
        </div>
      </div>
      <div role="rowgroup" className="block md:table-row-group">
        {block.rows.map((row, rowIndex) => (
          <div key={rowIndex} role="row" className="block border-b border-foreground/10 py-3 md:table-row md:py-0">
            {row.map((cell, cellIndex) => (
              <div
                key={cellIndex}
                role="cell"
                data-label={block.head[cellIndex]}
                className="min-w-0 break-words py-1 before:block before:text-xs before:font-semibold before:uppercase before:tracking-wide before:text-foreground/60 before:content-[attr(data-label)] md:table-cell md:border-b md:border-foreground/10 md:py-3 md:pr-5 md:align-top md:before:hidden"
              >
                <Text text={cell} context={context} />
              </div>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}

export function LegalDocumentView({ document, context }: { document: LegalDocument; context: LegalTextContext }) {
  const others = LEGAL_DOCUMENTS.filter((doc) => doc.slug !== document.slug);

  return (
    <div className="mt-10 md:mt-14 max-w-[48rem]">
      <p className="inline-block rounded-full bg-accent-soft px-3 py-1 text-sm font-medium">
        Проект документа · демонстрационный образец
      </p>
      <h1 className="mt-4 text-3xl md:text-4xl font-semibold leading-[1.15] text-balance hyphens-auto break-words">
        {document.title}
      </h1>
      <p className="mt-4 text-base opacity-70 leading-relaxed">{document.subtitle}</p>

      <p
        role="note"
        className="mt-6 rounded-2xl border border-foreground/15 bg-accent-soft/45 p-4 text-sm leading-relaxed md:p-5"
      >
        <Text text={document.notice} context={context} />
      </p>

      {document.sections.map((section, sectionIndex) => (
        <section key={section.heading ?? sectionIndex} className="mt-10 md:mt-12">
          {section.heading && <h2 className="text-xl font-semibold">{section.heading}</h2>}
          <div className="mt-4 space-y-4 text-base leading-relaxed">
            {section.blocks.map((block, blockIndex) =>
              block.kind === "p" ? (
                <p key={blockIndex} className="break-words">
                  <Text text={block.text} context={context} />
                </p>
              ) : (
                <Table key={blockIndex} block={block} context={context} />
              ),
            )}
          </div>
        </section>
      ))}

      <nav aria-labelledby="other-documents" className="mt-14 border-t border-foreground/10 pt-8">
        <h2 id="other-documents" className="text-xl font-semibold">
          Другие документы
        </h2>
        <ul className="mt-4 space-y-2 text-base">
          {others.map((doc) => (
            <li key={doc.slug}>
              <Link href={legalDocumentHref(doc.slug)} className={linkClass}>
                {doc.title}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
    </div>
  );
}
