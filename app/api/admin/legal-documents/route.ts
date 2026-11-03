import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { failure, guardWrite, storageFailure } from "@/lib/documentApi";
import { MAX_CUSTOM_DOCUMENTS } from "@/lib/documentFile";
import { addCustomDocument } from "@/lib/siteDocuments";

/** Добавить свой документ отеля: только название, дальше — черновик. На сайте его нет до публикации */
const createSchema = z.strictObject({ title: z.string().max(1000) });

export async function POST(request: NextRequest) {
  const denied = await guardWrite(request);
  if (denied) return denied;
  const parsed = createSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return failure("invalid_input", 400);
  try {
    const result = addCustomDocument(parsed.data.title);
    if (!result.ok) {
      if (result.error === "invalid_title") return failure("invalid_title", 400, { message: "Укажите название документа — до 120 символов." });
      return failure("limit_reached", 409, { message: `Своих документов уже ${MAX_CUSTOM_DOCUMENTS} — это предел. Удалите ненужный и повторите.` });
    }
    return NextResponse.json({ id: result.document.id }, { status: 201 });
  } catch (error) {
    return storageFailure(error);
  }
}
