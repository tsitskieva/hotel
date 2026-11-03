import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { requireSession } from "@/lib/auth/requireSession";
import { readDocumentFile } from "@/lib/db/documents";
import { DOCUMENT_ID, contentDisposition } from "@/lib/documentFile";
import { failure } from "@/lib/documentApi";

export const dynamic = "force-dynamic";

/** «Исходный PDF» в админке: старый файл, с которого перенесён текст. Только под сессией, не кэшируется; загрузки больше нет */
export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  if (!(await requireSession())) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const { id } = await params;
  if (!DOCUMENT_ID.test(id)) return failure("not_found", 404);
  const doc = readDocumentFile(db, id);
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
