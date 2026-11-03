import { createHash } from "node:crypto";
import PDFDocument from "pdfkit";
import { pdfFontPath } from "@/lib/documentFont";
import type { ResolvedBlock, ResolvedSpan } from "@/lib/documentBody";

/**
 * PDF документа. Собирается на сервере по запросу из тех же блоков, что и страница (resolveBody), и нигде не хранится: сохранённый при
 * публикации файл разошёлся бы со страницей при первой правке реквизитов. Chrome не нужен, кириллицу даёт встроенный шрифт.
 */

/** Менять при правке вида PDF: от неё зависит ETag, браузеры заберут новую версию */
const PDF_LAYOUT_VERSION = "1";

export interface DocumentPdfInput {
  title: string;
  /** «Редакция от 28 октября 2026 года» */
  editionLine: string;
  /** Плашка и заметка демо-режима; null — вне демо */
  demo: { plaque: string; notice?: string } | null;
  blocks: ResolvedBlock[];
  /** Домен сайта: путь `/guests` в ссылке становится полным адресом */
  domain: string;
}

const TEXT = "#1f1a17";
const MUTED = "#6b625b";
const LINK = "#8a4b2a";
const MARGIN = { top: 62, bottom: 62, left: 62, right: 62 };

const externalHref = (href: string, domain: string): string => (href.startsWith("/") && domain ? `https://${domain}${href}` : href);

export function documentPdfEtag(input: DocumentPdfInput): string {
  return createHash("sha256").update(PDF_LAYOUT_VERSION).update(JSON.stringify(input)).digest("hex");
}

function writeSpans(doc: PDFKit.PDFDocument, spans: ResolvedSpan[], options: { size: number; x?: number; width?: number; gap: number; forceBold?: boolean; domain: string }): void {
  const { size, x, width, gap, forceBold, domain } = options;
  doc.fontSize(size).fillColor(TEXT);
  if (x !== undefined) doc.x = x;
  spans.forEach((span, index) => {
    const continued = index < spans.length - 1;
    const link = span.href ? externalHref(span.href, domain) : null;
    doc
      .font(forceBold || span.bold ? "bold" : "regular")
      .fillColor(link ? LINK : TEXT)
      .text(span.text, x, undefined, { width, continued, link: link ?? undefined, underline: Boolean(link), lineGap: 2.5 });
  });
  doc.moveDown(gap);
}

export function renderDocumentPdf(input: DocumentPdfInput): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: "A4",
      margins: MARGIN,
      bufferPages: true,
      autoFirstPage: true,
      lang: "ru-RU",
      displayTitle: true,
      info: { Title: input.title },
    });
    const chunks: Buffer[] = [];
    doc.on("data", (chunk: Buffer) => chunks.push(chunk));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);

    doc.registerFont("regular", pdfFontPath("regular"));
    doc.registerFont("bold", pdfFontPath("bold"));
    const left = MARGIN.left;
    const contentWidth = doc.page.width - MARGIN.left - MARGIN.right;

    if (input.demo) {
      doc.font("bold").fontSize(9.5).fillColor(MUTED).text(input.demo.plaque, left, undefined, { width: contentWidth });
      if (input.demo.notice) doc.font("regular").fontSize(9).text(input.demo.notice, left, undefined, { width: contentWidth, lineGap: 2 });
      doc.moveDown(1);
    }
    doc.font("bold").fontSize(20).fillColor(TEXT).text(input.title, left, undefined, { width: contentWidth, lineGap: 2 });
    doc.moveDown(0.35);
    doc.font("regular").fontSize(10).fillColor(MUTED).text(input.editionLine, left, undefined, { width: contentWidth });
    doc.moveDown(1.2);

    for (const block of input.blocks) {
      if (block.kind === "h2" || block.kind === "h3") {
        const size = block.kind === "h2" ? 13.5 : 11.5;
        // Заголовок не остаётся один внизу страницы: нужно место под него и строку текста
        if (doc.y + size * 4 > doc.page.height - MARGIN.bottom) doc.addPage();
        doc.moveDown(block.kind === "h2" ? 0.7 : 0.3);
        if (block.kind === "h2") doc.outline.addItem(block.spans.map((span) => span.text).join(""));
        writeSpans(doc, block.spans, { size, x: left, width: contentWidth, gap: 0.35, forceBold: true, domain: input.domain });
      } else if (block.kind === "p") {
        writeSpans(doc, block.spans, { size: 10.5, x: left, width: contentWidth, gap: 0.55, domain: input.domain });
      } else {
        const indent = 14;
        for (const item of block.items) {
          if (doc.y + 20 > doc.page.height - MARGIN.bottom) doc.addPage();
          const top = doc.y;
          doc.font("regular").fontSize(10.5).fillColor(TEXT).text("•", left, top, { lineBreak: false });
          doc.y = top;
          writeSpans(doc, item, { size: 10.5, x: left + indent, width: contentWidth - indent, gap: 0.3, domain: input.domain });
        }
        doc.x = left;
        doc.moveDown(0.3);
      }
    }

    // Номера страниц: нижнее поле на время записи снимается, иначе текст в нём создал бы новую страницу
    const range = doc.bufferedPageRange();
    for (let index = 0; index < range.count; index += 1) {
      doc.switchToPage(range.start + index);
      doc.page.margins.bottom = 0;
      doc
        .font("regular")
        .fontSize(8.5)
        .fillColor(MUTED)
        .text(`Стр. ${index + 1} из ${range.count}`, left, doc.page.height - 40, { width: contentWidth, align: "right", lineBreak: false });
      doc.page.margins.bottom = MARGIN.bottom;
    }
    doc.end();
  });
}

const CACHE_LIMIT = 16;
const cache = new Map<string, Buffer>();

/** Последние сборки в памяти процесса: сервер работает одним процессом, ключ — хэш всех входных данных */
export async function cachedDocumentPdf(input: DocumentPdfInput): Promise<{ etag: string; content: Buffer }> {
  const etag = documentPdfEtag(input);
  const hit = cache.get(etag);
  if (hit) return { etag, content: hit };
  const content = await renderDocumentPdf(input);
  cache.set(etag, content);
  if (cache.size > CACHE_LIMIT) cache.delete(cache.keys().next().value as string);
  return { etag, content };
}
