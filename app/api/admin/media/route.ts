import { NextRequest, NextResponse } from "next/server";
import { requireSession } from "@/lib/auth/requireSession";
import { isSameOrigin } from "@/lib/auth/sameOrigin";
import { db } from "@/lib/db";
import { getMediaDir } from "@/lib/media/mediaDir";
import { ingestUpload } from "@/lib/media/upload";

/**
 * Загрузка изображения (задача C7, M2). Тело запроса — сам файл (не multipart): так размер читается
 * и ограничивается по ходу, без разбора формы целиком в память. Ответ — описание сохранённого
 * мастера (id, адрес, размеры), привязывает его к месту показа отдельный шаг (M5).
 *
 * Сначала вход и проверка источника запроса, и только потом слот и чтение тела: чужой запрос не
 * занимает ни слот, ни диск. Все пределы и порядок освобождения — lib/media/upload.ts.
 */
export async function POST(request: NextRequest) {
  const session = await requireSession();
  if (!session) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  if (!isSameOrigin(request)) {
    return NextResponse.json({ error: "bad_origin" }, { status: 403 });
  }

  const result = await ingestUpload({
    body: request.body,
    contentLength: request.headers.get("content-length"),
    signal: request.signal,
    db,
    mediaDir: getMediaDir(),
  });

  if (!result.ok) {
    // Клиент ушёл — отвечать некому
    if (result.error === "client_aborted") return new NextResponse(null, { status: 499 });
    const headers = result.status === 503 ? { "Retry-After": "10" } : undefined;
    return NextResponse.json({ error: result.error, message: result.message }, { status: result.status, headers });
  }
  return NextResponse.json({ media: result.media, outcome: result.outcome }, { status: result.outcome === "existing" ? 200 : 201 });
}
