import { NextRequest, NextResponse } from "next/server";
import { requireSession } from "@/lib/auth/requireSession";
import { DOCUMENT_ID, contentDisposition } from "@/lib/documentFile";
import { documentView, failure, guardWrite, revisionParam, storageFailure } from "@/lib/documentApi";
import { DOCUMENT_UPLOAD_STATUS, DOCUMENT_UPLOAD_TEXT, receiveDocument } from "@/lib/documentUpload";
import { readAdminFile, replaceDocument } from "@/lib/documents";

export const dynamic = "force-dynamic";

/**
 * GET — админский просмотр файла любого документа, скрытого тоже («Открыть» в админке). Только под
 * сессией, не кэшируется, публичная выдача (/documents/<id>.pdf) от него не зависит и скрытый документ
 * по своему публичному адресу по-прежнему не отдаёт.
 *
 * PUT — заменить файл. Тело — сам PDF, `?revision=` — версия документа, с которой открыта вкладка.
 * Файл принимается и проверяется целиком ДО записи; замена — один UPDATE под блокировкой с проверкой версии:
 * любой отказ (формат, размер, обрыв, версия, сбой записи) оставляет прежний PDF нетронутым. Адрес,
 * название, показ и назначение сохраняются.
 */
export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  if (!(await requireSession())) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const { id } = await params;
  if (!DOCUMENT_ID.test(id)) return failure("not_found", 404);
  const doc = readAdminFile(id);
  if (!doc) return failure("not_found", 404);
  return new Response(new Uint8Array(doc.content), {
    status: 200,
    headers: {
      "Content-Type": "application/pdf",
      "Content-Length": String(doc.content.length),
      "Content-Disposition": contentDisposition(doc.title, "inline"),
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

export async function PUT(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const denied = await guardWrite(request);
  if (denied) return denied;
  const { id } = await params;
  if (!DOCUMENT_ID.test(id)) return failure("not_found", 404);
  const revision = revisionParam(request);
  if (revision === null) return failure("invalid_input", 400);

  const received = await receiveDocument({ body: request.body, contentLength: request.headers.get("content-length"), signal: request.signal });
  if (!received.ok) {
    if (received.error === "client_aborted") return new NextResponse(null, { status: 499 });
    const headers = received.error === "busy" ? { "Retry-After": "10" } : undefined;
    return NextResponse.json(
      { error: received.error, message: DOCUMENT_UPLOAD_TEXT[received.error] },
      { status: DOCUMENT_UPLOAD_STATUS[received.error], headers }
    );
  }

  try {
    const result = replaceDocument(id, revision, received.data);
    if (!result.ok) return failure(result.error, result.error === "stale" ? 409 : 404);
    return NextResponse.json({ document: documentView(result.document) });
  } catch (error) {
    return storageFailure(error);
  }
}
