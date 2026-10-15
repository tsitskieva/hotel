import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { DOCUMENT_ID, MAX_DOCUMENTS } from "@/lib/documentFile";
import { failure, guardWrite, storageFailure } from "@/lib/documentApi";
import { orderDocuments } from "@/lib/documents";

/**
 * Порядок документов. `expected` — порядок, который владелец видел, `order` — новый (перестановка того же
 * состава). Текущий порядок не совпал с `expected` — 409 `stale`: состав или порядок уже меняли в другой
 * вкладке, в том числе другой перестановкой при том же составе. Ничего не пишется.
 */
const ids = z.array(z.string().regex(DOCUMENT_ID)).max(MAX_DOCUMENTS);
const schema = z.strictObject({ expected: ids, order: ids });

export async function PUT(request: NextRequest) {
  const denied = await guardWrite(request);
  if (denied) return denied;
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return failure("invalid_input", 400);
  try {
    const result = orderDocuments(parsed.data.expected, parsed.data.order);
    if (!result.ok) return failure(result.error, result.error === "stale" ? 409 : 400);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return storageFailure(error);
  }
}
