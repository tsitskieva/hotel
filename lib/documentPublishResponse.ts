import { revalidatePath } from "next/cache";
import { NextResponse } from "next/server";
import { failure, storageFailure } from "@/lib/documentApi";
import { publishBlockText } from "@/lib/documentPublish";
import type { PublishResult } from "@/lib/db/siteDocuments";

/** Ответ ручек публикации и возврата редакции: одинаковые отказы и один вид ошибки записи */
export function publishResponse(run: () => PublishResult): NextResponse {
  let result: PublishResult;
  try {
    result = run();
  } catch (error) {
    return storageFailure(error);
  }
  // Подвал заранее собранной страницы 404 показывает ссылки на документы
  if (result.ok) revalidatePath("/", "layout");
  if (result.ok) return NextResponse.json({ revision: result.document.revision, slug: result.document.slug, editionId: result.edition.id });
  if (result.error === "publish_blocked") {
    return failure("publish_blocked", 409, { blocks: result.blocks.map(publishBlockText) });
  }
  if (result.error === "no_changes") return failure("no_changes", 409, { message: "Текст не менялся с прошлой публикации: новая редакция не нужна." });
  if (result.error === "already_current") return failure("already_current", 409, { message: "Эта редакция и так действует." });
  return failure(result.error, result.error === "stale" ? 409 : 404);
}
