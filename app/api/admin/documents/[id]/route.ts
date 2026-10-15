import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { DOCUMENT_ID, DOCUMENT_PURPOSES, parseDocumentTitle } from "@/lib/documentFile";
import { documentView, failure, guardWrite, revisionParam, storageFailure } from "@/lib/documentApi";
import { changeDocument, removeDocument } from "@/lib/documents";

/**
 * Изменить документ (PATCH: название, показ, назначение) и удалить его (DELETE). Обе записи сверяют версию
 * документа (`revision` — та, с которой открыта вкладка): документ уже изменили или удалили — 409 `stale`,
 * ничего не пишется. Заменить файл — PUT .../file. Назначение занято другим документом (скрытым тоже) —
 * 409 `purpose_taken` с названием того документа; с `transferPurpose: true` назначение переносится явно.
 */

const patchSchema = z.strictObject({
  revision: z.number().int().min(1),
  title: z.string().max(1000).optional(),
  isPublished: z.boolean().optional(),
  purpose: z.enum(DOCUMENT_PURPOSES).nullable().optional(),
  transferPurpose: z.boolean().optional(),
});

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const denied = await guardWrite(request);
  if (denied) return denied;
  const { id } = await params;
  if (!DOCUMENT_ID.test(id)) return failure("not_found", 404);

  const parsed = patchSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return failure("invalid_input", 400);
  const { revision, title: rawTitle, ...rest } = parsed.data;
  let title: string | undefined;
  if (rawTitle !== undefined) {
    const checked = parseDocumentTitle(rawTitle);
    if (checked === null) return failure("invalid_title", 400, { message: "Укажите название документа — до 120 символов." });
    title = checked;
  }

  try {
    const result = changeDocument(id, revision, { ...rest, ...(title !== undefined ? { title } : {}) });
    if (!result.ok) {
      if (result.error === "purpose_taken") return failure("purpose_taken", 409, { holder: result.holder });
      return failure(result.error, result.error === "stale" ? 409 : 404);
    }
    return NextResponse.json({ document: documentView(result.document), movedFrom: result.movedFrom });
  } catch (error) {
    return storageFailure(error);
  }
}

export async function DELETE(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const denied = await guardWrite(request);
  if (denied) return denied;
  const { id } = await params;
  if (!DOCUMENT_ID.test(id)) return failure("not_found", 404);
  const revision = revisionParam(request);
  if (revision === null) return failure("invalid_input", 400);

  try {
    const result = removeDocument(id, revision);
    if (!result.ok) return failure(result.error, result.error === "stale" ? 409 : 404);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return storageFailure(error);
  }
}
