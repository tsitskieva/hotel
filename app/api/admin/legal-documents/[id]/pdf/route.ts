import { NextRequest, NextResponse } from "next/server";
import { requireSession } from "@/lib/auth/requireSession";
import { failure } from "@/lib/documentApi";
import { DOCUMENT_ID, contentDisposition, isDownloadRequest } from "@/lib/documentFile";
import { renderDocumentPdf } from "@/lib/documentPdf";
import { documentPdfInput, getDocumentPreview } from "@/lib/siteDocuments";

export const dynamic = "force-dynamic";

/** PDF черновика или старой редакции (`?edition=`) из предпросмотра. Только под сессией, не кэшируется */
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  if (!(await requireSession())) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const { id } = await params;
  if (!DOCUMENT_ID.test(id)) return failure("not_found", 404);
  const editionParam = request.nextUrl.searchParams.get("edition");
  if (editionParam !== null && !/^\d{1,9}$/.test(editionParam)) return failure("not_found", 404);
  const preview = getDocumentPreview(id, editionParam === null ? undefined : Number(editionParam));
  if (!preview) return failure("not_found", 404);
  const content = await renderDocumentPdf(documentPdfInput(preview.view));
  return new Response(new Uint8Array(content), {
    status: 200,
    headers: {
      "Content-Type": "application/pdf",
      "Content-Length": String(content.length),
      "Content-Disposition": contentDisposition(preview.view.title, isDownloadRequest(request.nextUrl.searchParams) ? "attachment" : "inline"),
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
