import { DOCUMENT_FILE_NAME, contentDisposition, isDownloadRequest } from "@/lib/documentFile";
import { readPublishedFile, readPublishedHead } from "@/lib/documents";

// Содержимое и публикация меняются владельцем в любой момент: ответ не кэшируется самим Next
export const dynamic = "force-dynamic";

/**
 * Публичная выдача PDF: /documents/<id>.pdf. Адрес держится за документом, а не за версией файла: замена
 * меняет содержимое под тем же адресом, старые версии не хранятся. Только опубликованные; скрытого и
 * удалённого для этой ручки нет — оба дают 404 (существование скрытого не раскрывается).
 *
 * Порядок: строгая проверка имени до базы → публикация и существование → только потом ETag/304 → файл.
 * Скрытый документ поэтому не получит 304 по старому ETag: после скрытия клиент, пришедший с
 * If-None-Match, увидит 404. `Cache-Control: no-cache` — браузер каждый раз спрашивает, не сменился ли
 * файл, и после замены получает новый. Уже скачанные копии отозвать нельзя.
 *
 * Два режима одного адреса: без параметра — просмотр (`Content-Disposition: inline`), `?download=1` — явное скачивание
 * (`attachment`, то же безопасное имя файла). Остальные значения параметра — просмотр. Режим меняет только заголовок
 * Content-Disposition: публикация, 404, ETag/304 и содержимое одинаковы. Браузер может применять собственные настройки
 * просмотра PDF (встроенный просмотрщик или загрузка) — принудительного встроенного просмотра обещать нельзя.
 *
 * Админский просмотр скрытого — отдельная ручка под сессией (/api/admin/documents/<id>/file).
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

async function respond(request: Request, params: Promise<{ file: string }>, withBody: boolean): Promise<Response> {
  const { file } = await params;
  const match = DOCUMENT_FILE_NAME.exec(file);
  if (!match) return notFound();
  const id = match[1];

  const head = readPublishedHead(id);
  if (!head) return notFound();
  const etag = `"${head.sha256}"`;
  const base = { "Cache-Control": "no-cache", "X-Content-Type-Options": "nosniff" };
  if (matches(request.headers.get("if-none-match"), etag)) return new Response(null, { status: 304, headers: { ...base, ETag: etag } });

  // Между двумя чтениями документ могли скрыть, удалить или заменить: решает второе
  const doc = readPublishedFile(id);
  if (!doc) return notFound();
  const headers = {
    ...base,
    ETag: `"${doc.sha256}"`,
    "Content-Type": "application/pdf",
    "Content-Length": String(doc.content.length),
    "Content-Disposition": contentDisposition(doc.title, isDownloadRequest(new URL(request.url).searchParams) ? "attachment" : "inline"),
  };
  return new Response(withBody ? new Uint8Array(doc.content) : null, { status: 200, headers });
}

export async function GET(request: Request, { params }: { params: Promise<{ file: string }> }) {
  return respond(request, params, true);
}

export async function HEAD(request: Request, { params }: { params: Promise<{ file: string }> }) {
  return respond(request, params, false);
}
