import { NextRequest, NextResponse } from "next/server";
import { failure, guardWrite, revisionParam, storageFailure } from "@/lib/documentApi";
import { DOCUMENT_UPLOAD_STATUS, DOCUMENT_UPLOAD_TEXT, receiveDocument } from "@/lib/documentUpload";
import { getMenuSlotState, isMenuSlotInUse, removeMenuFile, uploadMenuFile } from "@/lib/restaurant";

/**
 * PDF-меню ресторана: PUT — загрузить файл в позицию или заменить его, DELETE — удалить. Позиции три (main, breakfast, bar);
 * позиция, которую студия не предусмотрела, — 404 (её файл не отдаётся и не правится). Обе записи сверяют версию позиции
 * (`?revision=`, для пустой позиции — 0): позицию уже изменили в другой вкладке — 409 `stale` с актуальным состоянием,
 * ничего не пишется.
 *
 * PUT: тело — сам PDF (не multipart). Файл принимается и проверяется ЦЕЛИКОМ до записи (слоты, размер по реальным байтам, срок,
 * простой, отмена клиентом, формат по содержимому — lib/documentUpload.ts, те же правила и слоты, что у документов страницы
 * «Гостям»); замена — один UPDATE с проверкой версии: любой отказ оставляет прежний PDF нетронутым. Публичный адрес позиции
 * не меняется. Это не `documents`: меню не попадает ни в «Документы», ни в админку реквизитов.
 */

type Params = { params: Promise<{ slot: string }> };

export async function PUT(request: NextRequest, { params }: Params) {
  const denied = await guardWrite(request);
  if (denied) return denied;
  const { slot } = await params;
  if (!isMenuSlotInUse(slot)) return failure("not_found", 404);
  const revision = revisionParam(request);
  if (revision === null) return failure("invalid_input", 400);

  // Дешёвый отказ до чтения тела; окончательно версию проверяет запись под блокировкой
  const before = getMenuSlotState(slot);
  if (before.revision !== revision) return NextResponse.json({ error: "stale", menu: before }, { status: 409 });

  const received = await receiveDocument({ body: request.body, contentLength: request.headers.get("content-length"), signal: request.signal });
  if (!received.ok) {
    // Клиент ушёл — отвечать некому
    if (received.error === "client_aborted") return new NextResponse(null, { status: 499 });
    const headers = received.error === "busy" ? { "Retry-After": "10" } : undefined;
    return NextResponse.json({ error: received.error, message: DOCUMENT_UPLOAD_TEXT[received.error] }, { status: DOCUMENT_UPLOAD_STATUS[received.error], headers });
  }

  try {
    const result = uploadMenuFile(slot, revision, received.data);
    if (!result.ok) return NextResponse.json({ error: result.error, menu: result.state }, { status: 409 });
    return NextResponse.json({ menu: result.state });
  } catch (error) {
    return storageFailure(error);
  }
}

export async function DELETE(request: NextRequest, { params }: Params) {
  const denied = await guardWrite(request);
  if (denied) return denied;
  const { slot } = await params;
  if (!isMenuSlotInUse(slot)) return failure("not_found", 404);
  const revision = revisionParam(request);
  if (revision === null) return failure("invalid_input", 400);

  try {
    const result = removeMenuFile(slot, revision);
    if (!result.ok) return NextResponse.json({ error: result.error, menu: result.state }, { status: result.error === "stale" ? 409 : 404 });
    return NextResponse.json({ menu: result.state });
  } catch (error) {
    return storageFailure(error);
  }
}
