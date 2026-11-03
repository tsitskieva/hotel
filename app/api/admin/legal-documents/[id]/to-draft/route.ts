import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { failure, guardWrite, storageFailure } from "@/lib/documentApi";
import { DOCUMENT_ID } from "@/lib/documentFile";
import { takeEditionToDraft } from "@/lib/siteDocuments";

/** Взять текст редакции в черновик: сайт не меняется. Так проверяют и правят машинный текст из старого PDF перед публикацией */
const schema = z.strictObject({ revision: z.number().int().min(1), editionId: z.number().int().min(1) });

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const denied = await guardWrite(request);
  if (denied) return denied;
  const { id } = await params;
  if (!DOCUMENT_ID.test(id)) return failure("not_found", 404);
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return failure("invalid_input", 400);
  try {
    const result = takeEditionToDraft(id, parsed.data.revision, parsed.data.editionId);
    if (!result.ok) return failure(result.error, result.error === "stale" ? 409 : 404);
    return NextResponse.json({ revision: result.document.revision });
  } catch (error) {
    return storageFailure(error);
  }
}
