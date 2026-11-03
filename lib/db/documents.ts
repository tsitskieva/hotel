import type Database from "better-sqlite3";

/**
 * Старые PDF-документы (таблица documents). Таблица заморожена: новый код её только читает — перенос текста в новую модель
 * (lib/db/documentsHandoff.ts, lib/documentLegacyPdf.ts), «Исходный PDF» в админке. Документы сайта теперь в lib/db/siteDocuments.ts.
 * Таблица остаётся, чтобы откат на прежний код видел всё прежним.
 */

export interface LegacyDocumentFile {
  content: Buffer;
  title: string;
}

/** Файл старого документа, скрытого тоже: перенос и админский просмотр */
export function readDocumentFile(database: Database.Database, id: string): LegacyDocumentFile | null {
  const row = database.prepare("SELECT content, title FROM documents WHERE id = ?").get(id) as LegacyDocumentFile | undefined;
  return row ?? null;
}
