import { NextRequest, NextResponse } from "next/server";
import { MAX_DOCUMENTS, parseDocumentTitle } from "@/lib/documentFile";
import { DOCUMENT_UPLOAD_STATUS, DOCUMENT_UPLOAD_TEXT, receiveDocument } from "@/lib/documentUpload";
import { documentView, failure, guardWrite, storageFailure } from "@/lib/documentApi";
import { addDocument, countDocuments } from "@/lib/documents";

/**
 * Добавить PDF-документ. Тело запроса — сам файл (не multipart): размер читается и ограничивается по
 * ходу, без разбора формы целиком; название — в query (`?title=`). Документ создаётся СКРЫТЫМ — на
 * сайте появится после явного показа (PATCH). Сначала вход и источник запроса, затем название и
 * лимит (дешёвые отказы без чтения тела), затем чтение с пределами (lib/documentUpload.ts). В базу
 * ничего не пишется, пока файл не принят и не проверен целиком; лимит числа документов окончательно
 * проверяет сама запись под блокировкой.
 */
export async function POST(request: NextRequest) {
  const denied = await guardWrite(request);
  if (denied) return denied;

  const title = parseDocumentTitle(request.nextUrl.searchParams.get("title") ?? "");
  if (title === null) return failure("invalid_title", 400, { message: "Укажите название документа — до 120 символов." });
  if (countDocuments() >= MAX_DOCUMENTS) {
    return failure("limit_reached", 409, { message: `Документов уже ${MAX_DOCUMENTS} — это предел. Удалите ненужный и повторите.` });
  }

  const received = await receiveDocument({ body: request.body, contentLength: request.headers.get("content-length"), signal: request.signal });
  if (!received.ok) {
    // Клиент ушёл — отвечать некому
    if (received.error === "client_aborted") return new NextResponse(null, { status: 499 });
    const headers = received.error === "busy" ? { "Retry-After": "10" } : undefined;
    return NextResponse.json(
      { error: received.error, message: DOCUMENT_UPLOAD_TEXT[received.error] },
      { status: DOCUMENT_UPLOAD_STATUS[received.error], headers }
    );
  }

  let created: ReturnType<typeof addDocument>;
  try {
    created = addDocument(title, received.data);
  } catch (error) {
    return storageFailure(error);
  }
  if (!created.ok) {
    return failure("limit_reached", 409, { message: `Документов уже ${MAX_DOCUMENTS} — это предел. Удалите ненужный и повторите.` });
  }
  return NextResponse.json({ document: documentView(created.document) }, { status: 201 });
}
