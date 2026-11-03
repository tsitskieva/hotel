import type Database from "better-sqlite3";
import { siteConfig } from "@/config/site.config";
import { readHandoff, writeHandoff } from "@/lib/db/roomCategoriesHandoff";
import { insertCustomDocumentForHandoff, insertSystemDocumentForHandoff, readDocumentFieldValues } from "@/lib/db/siteDocuments";
import { missingFields } from "@/lib/documentBody";
import { SYSTEM_DOCUMENTS, type SystemDocumentRole } from "@/lib/documentPaths";
import { documentSeedEffectiveDate } from "@/config/legal-documents.config";
import { roleSeedBody } from "@/lib/documentSeeds";

/**
 * Перенос документов в новую модель (lib/db/siteDocuments.ts). Вызывается из lib/db.ts при каждом открытии базы, не импортирует
 * `@/lib/db`: соединение — параметр. После контактов и реквизитов: значения полей читает из них.
 *
 * Метка 'site_documents' в legacy_handoff: системные документы создаются один раз, удалить их нельзя, правки владельца перенос не
 * трогает. Демо-режим (`demoStubs.enabled`) и все поля заполнены — демо-текст становится действующей редакцией от
 * documentSeedEffectiveDate; иначе остаётся только черновиком: на сайте документа нет, в админке предупреждение. Реальному отелю
 * демо-текст сам на сайт не попадает.
 *
 * Старые PDF (таблица documents) новый код только читает: она остаётся как есть, поэтому откат на прежний код видит всё прежним.
 * Каждая строка без записи в document_legacy_files получает запись `pending`: системный документ по назначению или названию, иначе
 * новый свой документ (черновик, на сайте его нет; что файл был на сайте, запоминается и видно в админке). Этот шаг идёт при каждом открытии, а не один раз: файл, загруженный или заменённый
 * прежним кодом во время отката, будет замечен при повторной выкладке. Сам текст извлекается отдельно и асинхронно
 * (lib/documentLegacyPdf.ts): открытие базы синхронное, а чтение PDF — нет.
 *
 * Всё под BEGIN IMMEDIATE с повторной проверкой: базу разом открывают воркеры сборки и `db:ensure-admin`. Отказ откатывает всё.
 */

const MARKER_KEY = "site_documents";

/** Как назывались системные документы, когда были PDF. Назначение «Правила проживания» проверяется отдельно */
const LEGACY_TITLE_ROLES: Record<string, SystemDocumentRole> = {
  "правила проживания": "stay_rules",
  "условия бронирования, оплаты и отмены": "booking_terms",
  "условия бронирования": "booking_terms",
  "политика конфиденциальности": "privacy",
  "политика обработки персональных данных": "privacy",
  "согласие на обработку персональных данных": "consent",
  "файлы cookie и внешние сервисы": "cookies",
  "cookies и внешние сервисы": "cookies",
};

export function legacyPdfRole(input: { title: string; purpose: string | null }): SystemDocumentRole | null {
  if (input.purpose === "stay_rules") return "stay_rules";
  return LEGACY_TITLE_ROLES[input.title.replace(/\s+/g, " ").trim().toLowerCase()] ?? null;
}

export function documentsSwitched(database: Database.Database): boolean {
  return readHandoff(database, MARKER_KEY) !== undefined;
}

interface LegacyRow {
  id: string;
  title: string;
  sha256: string;
  purpose: string | null;
  is_published: number;
  known_sha: string | null;
  document_id: string | null;
}

/** Строки documents, которых перенос ещё не видел или которые заменили. Только чтение: обычное открытие базы ничего не пишет */
function unseenLegacyFiles(database: Database.Database): LegacyRow[] {
  return database
    .prepare(
      `SELECT d.id, d.title, d.sha256, d.purpose, d.is_published, f.legacy_sha256 AS known_sha, f.document_id
         FROM documents d LEFT JOIN document_legacy_files f ON f.legacy_document_id = d.id
        WHERE f.legacy_document_id IS NULL OR f.legacy_sha256 <> d.sha256
        ORDER BY d.sort_order, d.created_at, d.id`
    )
    .all() as LegacyRow[];
}

function registerLegacyFiles(database: Database.Database): number {
  const rows = unseenLegacyFiles(database);
  const roleDocument = database.prepare("SELECT id FROM site_documents WHERE role = ?").pluck();
  for (const row of rows) {
    if (row.known_sha !== null && row.document_id !== null) {
      // Файл заменили во время отката: документ тот же, текст переносится заново
      database.prepare("UPDATE document_legacy_files SET legacy_sha256 = ?, was_published = ?, status = 'pending' WHERE legacy_document_id = ?").run(row.sha256, row.is_published, row.id);
      continue;
    }
    const role = legacyPdfRole(row);
    const documentId = role ? (roleDocument.get(role) as string) : insertCustomDocumentForHandoff(database, row.title);
    database
      .prepare(
        `INSERT INTO document_legacy_files (legacy_document_id, legacy_sha256, document_id, was_published, status) VALUES (?, ?, ?, ?, 'pending')
         ON CONFLICT (legacy_document_id) DO UPDATE SET legacy_sha256 = excluded.legacy_sha256, document_id = excluded.document_id, was_published = excluded.was_published, status = 'pending'`
      )
      .run(row.id, row.sha256, documentId, row.is_published);
  }
  return rows.length;
}

/** Параметры — для `npm run check:documents`: другой демо-режим, сбой посреди переноса */
export function handoffDocuments(database: Database.Database, options: { demo?: boolean; failAfterSeed?: boolean } = {}): void {
  if (documentsSwitched(database) && unseenLegacyFiles(database).length === 0) return;
  const demo = options.demo ?? siteConfig.demoStubs.enabled;

  const outcome = database
    .transaction((): { seeded: boolean; legacy: number } => {
      let seeded = false;
      if (!documentsSwitched(database)) {
        const existing = database.prepare("SELECT role FROM site_documents WHERE role IS NOT NULL").pluck().all() as string[];
        const values = readDocumentFieldValues(database);
        SYSTEM_DOCUMENTS.forEach(({ role }, sortOrder) => {
          if (existing.includes(role)) return;
          const body = roleSeedBody(role);
          const publishable = demo && missingFields(body, values).length === 0;
          insertSystemDocumentForHandoff(database, { role, sortOrder, body, publish: publishable ? { effectiveDate: documentSeedEffectiveDate, values } : null });
        });
        if (options.failAfterSeed) throw new Error("проверка: сбой посреди переноса документов");
        writeHandoff(database, MARKER_KEY, { switchedAt: new Date().toISOString(), demo });
        seeded = true;
      }
      return { seeded, legacy: registerLegacyFiles(database) };
    })
    .immediate();

  if (outcome.seeded) console.info("[documents] системные документы перенесены в базу");
  if (outcome.legacy > 0) console.info(`[documents] старых PDF к переносу текста: ${outcome.legacy}`);
}
