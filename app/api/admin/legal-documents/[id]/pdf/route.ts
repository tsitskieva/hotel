import { NextRequest, NextResponse } from "next/server";
import { requireSession } from "@/lib/auth/requireSession";
import { failure } from "@/lib/documentApi";
import { DOCUMENT_ID, contentDisposition, isDownloadRequest } from "@/lib/documentFile";
import { renderDocumentPdf } from "@/lib/documentPdf";
import { documentPdfInput, getAcceptedDocumentPreview, getDocumentPreview } from "@/lib/siteDocuments";

export const dynamic = "force-dynamic";

/** PDF черновика, старой редакции (`?edition=`) или редакции, с которой согласился гость (`?acceptance=<номер заявки>`), из предпросмотра. Только под сессией, не кэшируется */
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  if (!(await requireSession())) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const { id } = await params;
  if (!DOCUMENT_ID.test(id)) return failure("not_found", 404);
  const editionParam = request.nextUrl.searchParams.get("edition");
  const acceptance = request.nextUrl.searchParams.get("acceptance");
  if ([editionParam, acceptance].some((param) => param !== null && !/^\d{1,9}$/.test(param))) return failure("not_found", 404);
  const preview = acceptance === null ? getDocumentPreview(id, editionParam === null ? undefined : Number(editionParam)) : getAcceptedDocumentPreview(id, Number(acceptance));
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
