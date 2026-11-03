import { db } from "@/lib/db";
import { readDocumentFile } from "@/lib/db/documents";
import { insertLegacyPdfEdition } from "@/lib/db/siteDocuments";
import { hotelDateOf } from "@/lib/dates";
import { MAX_DOCUMENT_BODY_BYTES, isBodyEmpty, normalizeBody, type DocBody } from "@/lib/documentBody";
import { collapseLetterSpacing, plainTextToBody } from "@/lib/documentPaste";

/**
 * Текст старых PDF (таблица documents) → история редакций. Перенос при открытии базы только записал, какой файл к какому документу
 * относится (lib/db/documentsHandoff.ts, статус `pending`): чтение PDF асинхронное, поэтому текст извлекается здесь, при заходе в
 * админку. Машинный текст никогда не публикуется сам: действующая редакция не меняется. Исходник остаётся в documents,
 * поэтому ничего не теряется и в админке есть ссылка на исходный PDF.
 */

/** Меньше — это не текст, а скан с подписью или мусор: остаётся исходный файл и предупреждение */
const MIN_TEXT_LENGTH = 20;
/**
 * Предел автоматического переноса. Разбор идёт в процессе сайта на общем сервере: файл в 2500 страниц занимал почти гигабайт памяти.
 * Документ гостиницы столько не занимает; большой файл остаётся исходным, текст переносят руками.
 */
const MAX_PDF_PAGES = 200;

export class LegacyPdfTooLarge extends Error {}

export async function extractPdfText(content: Buffer): Promise<string> {
  const { extractText, getDocumentProxy } = await import("unpdf");
  const pdf = await getDocumentProxy(new Uint8Array(content));
  if (pdf.numPages > MAX_PDF_PAGES) throw new LegacyPdfTooLarge();
  const { text } = await extractText(pdf, { mergePages: true });
  return text;
}

export function legacyTextBody(text: string): DocBody | null {
  if (text.replace(/\s+/g, "").length < MIN_TEXT_LENGTH) return null;
  const body = normalizeBody(plainTextToBody(collapseLetterSpacing(text)));
  return body && !isBodyEmpty(body) ? body : null;
}

type LegacyStatus = "extracted" | "no_text" | "failed" | "too_large";

interface PendingFile {
  legacy_document_id: string;
  legacy_sha256: string;
  document_id: string;
}

let running: Promise<void> | null = null;
/** Сбой чтения повторяется один раз за запуск сайта: файл с паролем не разбирается заново при каждом заходе в админку */
const failedThisRun = new Set<string>();

const PENDING_SQL = "SELECT legacy_document_id, legacy_sha256, document_id FROM document_legacy_files WHERE status IN ('pending', 'failed') AND document_id IS NOT NULL";

async function readLegacyFile(content: Buffer, title: string): Promise<{ status: LegacyStatus; body: DocBody | null }> {
  try {
    const body = legacyTextBody(await extractPdfText(content));
    if (!body) return { status: "no_text", body: null };
    if (Buffer.byteLength(JSON.stringify(body)) > MAX_DOCUMENT_BODY_BYTES) return { status: "too_large", body: null };
    return { status: "extracted", body };
  } catch (error) {
    if (error instanceof LegacyPdfTooLarge) return { status: "too_large", body: null };
    console.warn(`[documents] не удалось прочитать PDF «${title}»:`, error);
    return { status: "failed", body: null };
  }
}

async function extractPending(): Promise<void> {
  const pending = (db.prepare(PENDING_SQL).all() as PendingFile[]).filter((file) => !failedThisRun.has(file.legacy_document_id));
  for (const file of pending) {
    const source = readDocumentFile(db, file.legacy_document_id);
    if (!source) {
      // Файл удалён прежним кодом: переносить нечего
      db.prepare("UPDATE document_legacy_files SET status = 'no_text' WHERE legacy_document_id = ?").run(file.legacy_document_id);
      continue;
    }
    const { status, body } = await readLegacyFile(source.content, source.title);
    if (status === "failed") failedThisRun.add(file.legacy_document_id);
    const updatedAt = db.prepare("SELECT updated_at FROM documents WHERE id = ?").pluck().get(file.legacy_document_id) as string | undefined;
    // В базе момент UTC; дата редакции — дата отеля
    const changed = updatedAt ? new Date(`${updatedAt.replace(" ", "T")}Z`) : new Date();
    const stamp = updatedAt ?? changed.toISOString().replace("T", " ").slice(0, 23);
    // Запись одним куском с повторной проверкой статуса: две вкладки админки не создадут две редакции
    db.transaction(() => {
      const still = db.prepare("SELECT 1 FROM document_legacy_files WHERE legacy_document_id = ? AND status IN ('pending', 'failed') AND legacy_sha256 = ?").get(file.legacy_document_id, file.legacy_sha256);
      if (!still) return;
      if (body) insertLegacyPdfEdition(db, { documentId: file.document_id, title: source.title, body, effectiveDate: hotelDateOf(changed), publishedAt: stamp });
      db.prepare("UPDATE document_legacy_files SET status = ? WHERE legacy_document_id = ?").run(status, file.legacy_document_id);
    }).immediate();
  }
}

/** Разобрать ещё не разобранные файлы. Быстрый выход, если их нет; параллельные вызовы ждут один проход */
export async function extractPendingLegacyPdfs(): Promise<void> {
  const hasPending = (db.prepare(PENDING_SQL).all() as PendingFile[]).some((file) => !failedThisRun.has(file.legacy_document_id));
  if (!hasPending) return;
  running ??= extractPending().finally(() => {
    running = null;
  });
  await running;
}
