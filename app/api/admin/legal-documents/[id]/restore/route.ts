import { NextRequest } from "next/server";
import { z } from "zod";
import { failure, guardWrite } from "@/lib/documentApi";
import { DOCUMENT_ID } from "@/lib/documentFile";
import { publishResponse } from "@/lib/documentPublishResponse";
import { restoreSiteDocumentEdition } from "@/lib/siteDocuments";

/** Вернуть старую редакцию: новая редакция с тем же текстом и сегодняшней датой, проверки как у публикации */
const schema = z.strictObject({ revision: z.number().int().min(1), editionId: z.number().int().min(1) });

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const denied = await guardWrite(request);
  if (denied) return denied;
  const { id } = await params;
  if (!DOCUMENT_ID.test(id)) return failure("not_found", 404);
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return failure("invalid_input", 400);
  return publishResponse(() => restoreSiteDocumentEdition(id, parsed.data.revision, parsed.data.editionId));
}
