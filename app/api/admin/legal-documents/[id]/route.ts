import { revalidatePath } from "next/cache";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { failure, guardWrite, revisionParam, storageFailure } from "@/lib/documentApi";
import { MAX_DOCUMENT_BODY_BYTES, normalizeBody } from "@/lib/documentBody";
import { DOCUMENT_ID } from "@/lib/documentFile";
import { hideSiteDocument, removeSiteDocument, saveDocumentDraft } from "@/lib/siteDocuments";

/**
 * Черновик и показ документа. PATCH: `title`, `summary`, `body` — черновик, сайт не меняется; `isHidden` — показ своего документа, сразу.
 * Версия (`revision`) сверяется под блокировкой: документ изменили в другой вкладке — 409 `stale`, ничего не пишется. Браузеру сервер не
 * верит: текст приводится к закрытому составу (normalizeBody). DELETE — свой документ вместе с редакциями; системный нельзя.
 */

const SUMMARY_MAX = 200;

const patchSchema = z.strictObject({
  revision: z.number().int().min(1),
  title: z.string().max(1000).optional(),
  summary: z.string().max(2000).optional(),
  body: z.unknown().optional(),
  isHidden: z.boolean().optional(),
});

const oneLine = (text: string) => text.replace(/[\p{Cc}\p{Cf}]/gu, " ").replace(/\s+/g, " ").trim();

const statusOf = (error: string) => (error === "stale" ? 409 : error === "not_found" ? 404 : 400);

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const denied = await guardWrite(request);
  if (denied) return denied;
  const { id } = await params;
  if (!DOCUMENT_ID.test(id)) return failure("not_found", 404);

  // Заявленный размер — до чтения; настоящий проверяется после: заголовок может врать
  if (Number(request.headers.get("content-length") ?? 0) > MAX_DOCUMENT_BODY_BYTES * 2) return failure("body_too_large", 413, { message: "Текст документа слишком большой." });
  const raw = await request.text().catch(() => "");
  if (Buffer.byteLength(raw) > MAX_DOCUMENT_BODY_BYTES * 2) return failure("body_too_large", 413, { message: "Текст документа слишком большой." });
  let json: unknown = null;
  try {
    json = JSON.parse(raw);
  } catch {
    return failure("invalid_input", 400);
  }
  const parsed = patchSchema.safeParse(json);
  if (!parsed.success) return failure("invalid_input", 400);
  const { revision, title, summary, body, isHidden } = parsed.data;

  const cleanSummary = summary === undefined ? undefined : oneLine(summary);
  if (cleanSummary !== undefined && [...cleanSummary].length > SUMMARY_MAX) return failure("summary_too_long", 400, { message: `«Кратко о документе» — одна строка, до ${SUMMARY_MAX} символов.` });
  const cleanBody = body === undefined ? undefined : normalizeBody(body);
  if (cleanBody === null) return failure("invalid_body", 400);
  if (cleanBody && Buffer.byteLength(JSON.stringify(cleanBody)) > MAX_DOCUMENT_BODY_BYTES) return failure("body_too_large", 413, { message: "Текст документа слишком большой." });

  try {
    if (isHidden !== undefined) {
      if (title !== undefined || summary !== undefined || body !== undefined) return failure("invalid_input", 400);
      const result = hideSiteDocument(id, revision, isHidden);
      if (!result.ok) return failure(result.error, statusOf(result.error));
      revalidatePath("/", "layout");
      return NextResponse.json({ ok: true });
    }
    const result = saveDocumentDraft(id, revision, { title, summary: cleanSummary, body: cleanBody });
    if (!result.ok) {
      if (result.error === "invalid_title") return failure("invalid_title", 400, { message: "Укажите название документа — до 120 символов." });
      return failure(result.error, statusOf(result.error));
    }
    return NextResponse.json({ revision: result.document.revision });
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
    const result = removeSiteDocument(id, revision);
    if (!result.ok) return failure(result.error, statusOf(result.error));
    revalidatePath("/", "layout");
    return NextResponse.json({ ok: true });
  } catch (error) {
    return storageFailure(error);
  }
}
