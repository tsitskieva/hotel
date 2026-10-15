import { randomBytes } from "node:crypto";
import type Database from "better-sqlite3";
import { MAX_DOCUMENTS, type DocumentPurpose } from "@/lib/documentFile";

/**
 * PDF-документы страницы «Гостям» (таблица documents). Соединение — параметр: модуль не
 * импортирует `@/lib/db` (правило задачи 19); сайт и админка читают через lib/documents.ts.
 *
 * Файл лежит в строке (BLOB). Обычные списки и чтение метаданных выбирают только META_COLUMNS — колонку
 * `content` читают лишь выдача файла (readDocumentFile) и запись замены. Каждая запись — одна
 * транзакция BEGIN IMMEDIATE, внутри которой проверяются версия, лимит и уникальность назначения:
 * проверка и запись не разделены `await`.
 *
 * Версия документа (revision) растёт при любой правке самого документа: название, показ, назначение,
 * замена файла, а также когда назначение у него забрали переносом. Порядок версию не меняет —
 * его защищает сверка всего состава в reorderDocuments.
 */

const META_COLUMNS = "id, title, bytes, sha256, is_published, sort_order, purpose, revision, updated_at";

interface MetaRow {
  id: string;
  title: string;
  bytes: number;
  sha256: string;
  is_published: number;
  sort_order: number;
  purpose: DocumentPurpose | null;
  revision: number;
  updated_at: string;
}

export interface DocumentMeta {
  id: string;
  title: string;
  bytes: number;
  sha256: string;
  isPublished: boolean;
  sortOrder: number;
  purpose: DocumentPurpose | null;
  revision: number;
  updatedAt: string;
}

const toMeta = (row: MetaRow): DocumentMeta => ({
  id: row.id,
  title: row.title,
  bytes: row.bytes,
  sha256: row.sha256,
  isPublished: row.is_published === 1,
  sortOrder: row.sort_order,
  purpose: row.purpose,
  revision: row.revision,
  updatedAt: row.updated_at,
});

const NOW = "strftime('%Y-%m-%d %H:%M:%f', 'now')";
const ORDER = "ORDER BY sort_order, created_at, id";

/** Все документы, скрытые тоже, — для админки. Без содержимого файлов */
export function listDocuments(database: Database.Database): DocumentMeta[] {
  return (database.prepare(`SELECT ${META_COLUMNS} FROM documents ${ORDER}`).all() as MetaRow[]).map(toMeta);
}

/** Опубликованные документы в порядке владельца — для сайта. Без содержимого файлов */
export function listPublishedDocuments(database: Database.Database): DocumentMeta[] {
  return (database.prepare(`SELECT ${META_COLUMNS} FROM documents WHERE is_published = 1 ${ORDER}`).all() as MetaRow[]).map(toMeta);
}

export function getDocumentMeta(database: Database.Database, id: string): DocumentMeta | null {
  const row = database.prepare(`SELECT ${META_COLUMNS} FROM documents WHERE id = ?`).get(id) as MetaRow | undefined;
  return row ? toMeta(row) : null;
}

/** Опубликованный документ с назначением — для ссылки «Полные правила проживания →» */
export function getPublishedDocumentByPurpose(database: Database.Database, purpose: DocumentPurpose): DocumentMeta | null {
  const row = database.prepare(`SELECT ${META_COLUMNS} FROM documents WHERE purpose = ? AND is_published = 1`).get(purpose) as
    | MetaRow
    | undefined;
  return row ? toMeta(row) : null;
}

export interface DocumentFile {
  content: Buffer;
  sha256: string;
  bytes: number;
  title: string;
}

/**
 * Файл документа. `publishedOnly` — публичная выдача: скрытого документа для неё нет вообще.
 * Админский просмотр читает любой.
 */
export function readDocumentFile(database: Database.Database, id: string, publishedOnly: boolean): DocumentFile | null {
  const row = database
    .prepare(`SELECT content, sha256, bytes, title FROM documents WHERE id = ?${publishedOnly ? " AND is_published = 1" : ""}`)
    .get(id) as DocumentFile | undefined;
  return row ?? null;
}

/** Опубликованный документ без файла — для проверки ETag до чтения содержимого */
export function readPublishedDocumentHead(database: Database.Database, id: string): { sha256: string } | null {
  return (database.prepare("SELECT sha256 FROM documents WHERE id = ? AND is_published = 1").get(id) as { sha256: string } | undefined) ?? null;
}

export const newDocumentId = (): string => randomBytes(12).toString("hex");

export type CreateResult = { ok: true; document: DocumentMeta } | { ok: false; error: "limit_reached" };

/**
 * Добавить документ: скрытый, в конец списка. Лимит проверяется под блокировкой записи — два
 * параллельных добавления на 19 документах не дадут 21-й.
 */
export function createDocument(
  database: Database.Database,
  input: { title: string; content: Buffer; sha256: string },
  limit: number = MAX_DOCUMENTS
): CreateResult {
  return database
    .transaction((): CreateResult => {
      const count = database.prepare("SELECT COUNT(*) FROM documents").pluck().get() as number;
      if (count >= limit) return { ok: false, error: "limit_reached" };
      const next = (database.prepare("SELECT COALESCE(MAX(sort_order), -1) + 1 FROM documents").pluck().get() as number) ?? 0;
      const id = newDocumentId();
      database
        .prepare("INSERT INTO documents (id, title, content, bytes, sha256, sort_order) VALUES (?, ?, ?, ?, ?, ?)")
        .run(id, input.title, input.content, input.content.length, input.sha256, next);
      return { ok: true, document: getDocumentMeta(database, id)! };
    })
    .immediate();
}

export interface DocumentPatch {
  title?: string;
  isPublished?: boolean;
  /** undefined — не менять; null — снять назначение */
  purpose?: DocumentPurpose | null;
  /** Назначение уже у другого документа: забрать у него (явное согласие владельца) */
  transferPurpose?: boolean;
}

export type UpdateResult =
  | { ok: true; document: DocumentMeta; movedFrom: { id: string; title: string } | null }
  | { ok: false; error: "not_found" | "stale" }
  | { ok: false; error: "purpose_taken"; holder: { id: string; title: string } };

/**
 * Изменить название, показ или назначение. Версия сверяется под блокировкой; ничего не изменилось —
 * записи нет, версия не растёт. Назначение занято другим документом (скрытым тоже): без
 * `transferPurpose` — отказ `purpose_taken` с названием владельца назначения, ничего не пишется;
 * с ним — у прежнего назначение снимается (его версия растёт), у этого ставится, одной транзакцией.
 */
export function updateDocument(database: Database.Database, id: string, expectedRevision: number, patch: DocumentPatch): UpdateResult {
  return database
    .transaction((): UpdateResult => {
      const row = database.prepare(`SELECT ${META_COLUMNS} FROM documents WHERE id = ?`).get(id) as MetaRow | undefined;
      if (!row) return { ok: false, error: "not_found" };
      if (row.revision !== expectedRevision) return { ok: false, error: "stale" };

      const title = patch.title ?? row.title;
      const published = patch.isPublished === undefined ? row.is_published : patch.isPublished ? 1 : 0;
      const purpose = patch.purpose === undefined ? row.purpose : patch.purpose;
      if (title === row.title && published === row.is_published && purpose === row.purpose) {
        return { ok: true, document: toMeta(row), movedFrom: null };
      }

      let movedFrom: { id: string; title: string } | null = null;
      if (purpose !== null && purpose !== row.purpose) {
        const holder = database.prepare("SELECT id, title FROM documents WHERE purpose = ? AND id <> ?").get(purpose, id) as
          | { id: string; title: string }
          | undefined;
        if (holder) {
          if (!patch.transferPurpose) return { ok: false, error: "purpose_taken", holder };
          database.prepare(`UPDATE documents SET purpose = NULL, revision = revision + 1, updated_at = ${NOW} WHERE id = ?`).run(holder.id);
          movedFrom = holder;
        }
      }
      database
        .prepare(`UPDATE documents SET title = ?, is_published = ?, purpose = ?, revision = revision + 1, updated_at = ${NOW} WHERE id = ?`)
        .run(title, published, purpose, id);
      return { ok: true, document: getDocumentMeta(database, id)!, movedFrom };
    })
    .immediate();
}

export type ReplaceResult = { ok: true; document: DocumentMeta } | { ok: false; error: "not_found" | "stale" };

/**
 * Заменить файл документа одним UPDATE: содержимое, размер и хэш меняются вместе с версией, адрес,
 * название, показ и назначение остаются. Версия не совпала — ничего не пишется, прежний файл цел.
 * Старая версия файла не хранится и отдаться не может.
 */
export function replaceDocumentFile(
  database: Database.Database,
  id: string,
  expectedRevision: number,
  input: { content: Buffer; sha256: string }
): ReplaceResult {
  return database
    .transaction((): ReplaceResult => {
      const revision = database.prepare("SELECT revision FROM documents WHERE id = ?").pluck().get(id) as number | undefined;
      if (revision === undefined) return { ok: false, error: "not_found" };
      if (revision !== expectedRevision) return { ok: false, error: "stale" };
      database
        .prepare(`UPDATE documents SET content = ?, bytes = ?, sha256 = ?, revision = revision + 1, updated_at = ${NOW} WHERE id = ?`)
        .run(input.content, input.content.length, input.sha256, id);
      return { ok: true, document: getDocumentMeta(database, id)! };
    })
    .immediate();
}

export type DeleteResult = { ok: true } | { ok: false; error: "not_found" | "stale" };

/** Удалить документ насовсем. Версия не совпала — отказ: решение принималось про другое состояние */
export function deleteDocument(database: Database.Database, id: string, expectedRevision: number): DeleteResult {
  return database
    .transaction((): DeleteResult => {
      const revision = database.prepare("SELECT revision FROM documents WHERE id = ?").pluck().get(id) as number | undefined;
      if (revision === undefined) return { ok: false, error: "not_found" };
      if (revision !== expectedRevision) return { ok: false, error: "stale" };
      database.prepare("DELETE FROM documents WHERE id = ?").run(id);
      return { ok: true };
    })
    .immediate();
}

export type ReorderResult = { ok: true } | { ok: false; error: "stale" | "invalid_order" };

/**
 * Новый порядок документов. `expected` — порядок, который владелец видел, когда менял; он должен
 * совпасть с текущим целиком: так две перестановки при одинаковом составе не затирают друг друга
 * (вторая видела уже устаревший порядок), как и добавление или удаление документа в другой вкладке.
 * `order` — перестановка текущего состава.
 */
export function reorderDocuments(database: Database.Database, expected: string[], order: string[]): ReorderResult {
  return database
    .transaction((): ReorderResult => {
      const current = (database.prepare(`SELECT id FROM documents ${ORDER}`).pluck().all() as string[]);
      if (current.length !== expected.length || current.some((id, index) => id !== expected[index])) return { ok: false, error: "stale" };
      if (order.length !== current.length || new Set(order).size !== order.length || order.some((id) => !current.includes(id))) {
        return { ok: false, error: "invalid_order" };
      }
      const set = database.prepare("UPDATE documents SET sort_order = ? WHERE id = ?");
      order.forEach((id, index) => set.run(index, id));
      return { ok: true };
    })
    .immediate();
}
