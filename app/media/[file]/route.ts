import fsp from "node:fs/promises";
import path from "node:path";
import { MEDIA_FILE_NAME } from "@/lib/media/limits";
import { getMediaDir } from "@/lib/media/mediaDir";

/**
 * Выдача загруженных изображений из MEDIA_DIR (задача C7, M2). Имя — полный sha256 содержимого и
 * расширение: адрес меняется вместе с файлом, поэтому кэш вечный (immutable). Имя проходит строгую
 * проверку до обращения к диску, путь не собирается из чужого ввода: только каталог + имя,
 * подходящее под шаблон. Публичная ручка — как и сами фото на сайте; базу не читает.
 */
export async function GET(request: Request, { params }: { params: Promise<{ file: string }> }) {
  const { file } = await params;
  const match = MEDIA_FILE_NAME.exec(file);
  if (!match) return new Response("Not found", { status: 404 });

  const etag = `"${file.slice(0, 64)}"`;
  const headers = {
    "Content-Type": match[1] === "jpg" ? "image/jpeg" : "image/webp",
    "Cache-Control": "public, max-age=31536000, immutable",
    "X-Content-Type-Options": "nosniff",
    ETag: etag,
  };
  if (request.headers.get("if-none-match") === etag) return new Response(null, { status: 304, headers });

  let data: Buffer;
  try {
    data = await fsp.readFile(path.join(getMediaDir(), file));
  } catch {
    return new Response("Not found", { status: 404 });
  }
  return new Response(new Uint8Array(data), { status: 200, headers: { ...headers, "Content-Length": String(data.length) } });
}
