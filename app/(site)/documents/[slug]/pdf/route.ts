import { contentDisposition, isDownloadRequest } from "@/lib/documentFile";
import { cachedDocumentPdf, documentPdfEtag } from "@/lib/documentPdf";
import { documentPdfInput, getPublicDocumentView } from "@/lib/siteDocuments";

// Текст, реквизиты и показ меняются в админке в любой момент: ответ не кэшируется самим Next
export const dynamic = "force-dynamic";

/**
 * PDF документа: /documents/<slug>/pdf. Собирается по запросу из того же текста, что и страница, поэтому разойтись с ней не может
 * (lib/documentPdf.ts). Порядок: документ на сайте → ETag по входным данным → 304 без сборки → сборка. Скрытого и неопубликованного
 * документа для этой ручки нет: 404, и по старому ETag тоже. `?download=1` — скачивание, иначе просмотр.
 */

const notFound = () =>
  new Response("Not found", { status: 404, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" } });

/** If-None-Match: список тегов (слабый префикс W/ не важен) или «*» */
function matches(header: string | null, etag: string): boolean {
  if (!header) return false;
  return header.split(",").some((part) => {
    const tag = part.trim().replace(/^W\//, "");
    return tag === "*" || tag === etag;
  });
}

async function respond(request: Request, params: Promise<{ slug: string }>, withBody: boolean): Promise<Response> {
  const { slug } = await params;
  const view = getPublicDocumentView(slug);
  if (!view) return notFound();
  const input = documentPdfInput(view);
  const etag = `"${documentPdfEtag(input)}"`;
  const base = { "Cache-Control": "no-cache", "X-Content-Type-Options": "nosniff", ETag: etag };
  if (matches(request.headers.get("if-none-match"), etag)) return new Response(null, { status: 304, headers: base });

  const { content } = await cachedDocumentPdf(input);
  return new Response(withBody ? new Uint8Array(content) : null, {
    status: 200,
    headers: {
      ...base,
      "Content-Type": "application/pdf",
      "Content-Length": String(content.length),
      "Content-Disposition": contentDisposition(view.title, isDownloadRequest(new URL(request.url).searchParams) ? "attachment" : "inline"),
    },
  });
}

export async function GET(request: Request, { params }: { params: Promise<{ slug: string }> }) {
  return respond(request, params, true);
}

export async function HEAD(request: Request, { params }: { params: Promise<{ slug: string }> }) {
  return respond(request, params, false);
}
