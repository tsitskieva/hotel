import { randomBytes } from "node:crypto";
import type Database from "better-sqlite3";
import { siteConfig } from "@/config/site.config";
import { BOOKING_MAX_ROOMS_KEY, parseMaxRooms } from "@/lib/bookingFormSettings";
import { hotelToday } from "@/lib/dates";
import { readLegalDetails } from "@/lib/db/legalDetails";
import { readHotelContactsRow, rowToHotelContacts } from "@/lib/db/hotelContacts";
import { emptyBody, isBodyEmpty, parseBody, serializeBody, usedFields, type DocBody } from "@/lib/documentBody";
import { documentDomain, documentFieldValues } from "@/lib/documentFieldValues";
import type { DocumentFieldValues } from "@/lib/documentFields";
import { MAX_CUSTOM_DOCUMENTS, parseDocumentTitle } from "@/lib/documentFile";
import { DOCUMENT_PREVIEW_SEGMENT, systemDocument, type SystemDocumentRole } from "@/lib/documentPaths";
import { publishBlocks, type PublishBlock } from "@/lib/documentPublish";
import { roleSeedBody } from "@/lib/documentSeeds";
import { slugify, uniqueSlug } from "@/lib/slug";

/**
 * Документы сайта: запись и чтение. Соединение — параметр: модуль не импортирует `@/lib/db` (им пользуется перенос при открытии
 * базы, правило задачи 19); сайт и админка читают через lib/siteDocuments.ts.
 *
 * Каждая запись — одна транзакция BEGIN IMMEDIATE: версия документа, проверки публикации и запись не разделены `await`. Версия
 * (revision) растёт при любой правке документа; порядок её не меняет — его защищает сверка всего состава в reorderSiteDocuments.
 * Редакции неизменяемы (триггеры в schema.sql): возврат создаёт новую, а не переключает указатель назад — дата редакции отвечает на
 * вопрос «с какого дня действует».
 */

export type EditionOrigin = "seed" | "published" | "restored" | "legacy_pdf";

interface DocumentRow {
  id: string;
  role: SystemDocumentRole | null;
  slug: string | null;
  sort_order: number;
  is_hidden: number;
  draft_title: string | null;
  draft_summary: string;
  draft_body: string;
  current_edition_id: number | null;
  revision: number;
  updated_at: string;
}

interface EditionRow {
  id: number;
  document_id: string;
  title: string;
  summary: string;
  body: string;
  field_values: string;
  effective_date: string;
  published_at: string;
  origin: EditionOrigin;
  restored_from: number | null;
}

export interface SiteDocument {
  id: string;
  role: SystemDocumentRole | null;
  slug: string | null;
  sortOrder: number;
  isHidden: boolean;
  /** Название из черновика; у системного — закреплённое кодом */
  title: string;
  summary: string;
  body: DocBody;
  currentEditionId: number | null;
  revision: number;
  updatedAt: string;
}

export interface DocumentEdition {
  id: number;
  documentId: string;
  title: string;
  summary: string;
  body: DocBody;
  /** Тело как в базе: сравнение с демо-текстом без разбора */
  bodyJson: string;
  fieldValues: DocumentFieldValues;
  effectiveDate: string;
  publishedAt: string;
  origin: EditionOrigin;
  restoredFrom: number | null;
}

const toDocument = (row: DocumentRow): SiteDocument => ({
  id: row.id,
  role: row.role,
  slug: row.slug,
  sortOrder: row.sort_order,
  isHidden: row.is_hidden === 1,
  title: row.role ? systemDocument(row.role).title : (row.draft_title as string),
  summary: row.draft_summary,
  body: parseBody(row.draft_body),
  currentEditionId: row.current_edition_id,
  revision: row.revision,
  updatedAt: row.updated_at,
});

function parseValues(json: string): DocumentFieldValues {
  try {
    return JSON.parse(json) as DocumentFieldValues;
  } catch {
    return {};
  }
}

const toEdition = (row: EditionRow): DocumentEdition => ({
  id: row.id,
  documentId: row.document_id,
  title: row.title,
  summary: row.summary,
  body: parseBody(row.body),
  bodyJson: row.body,
  fieldValues: parseValues(row.field_values),
  effectiveDate: row.effective_date,
  publishedAt: row.published_at,
  origin: row.origin,
  restoredFrom: row.restored_from,
});

const NOW = "strftime('%Y-%m-%d %H:%M:%f', 'now')";
const ORDER = "ORDER BY sort_order, created_at, id";

export const newSiteDocumentId = (): string => randomBytes(12).toString("hex");

function readMaxRooms(database: Database.Database): number {
  const raw = database.prepare("SELECT value FROM site_settings WHERE key = ?").pluck().get(BOOKING_MAX_ROOMS_KEY) as string | undefined;
  let value: unknown;
  try {
    value = raw === undefined ? undefined : JSON.parse(raw);
  } catch {
    value = undefined;
  }
  return parseMaxRooms(value, siteConfig.booking.maxRoomsPerRequest);
}

/** Текущие значения полей: реквизиты, контакты и предел номеров из базы, остальное из настроек сайта */
export function readDocumentFieldValues(database: Database.Database): DocumentFieldValues {
  const contacts = readHotelContactsRow(database);
  const { booking, business, stayPolicy } = siteConfig;
  return documentFieldValues({
    legal: readLegalDetails(database),
    contacts: contacts ? rowToHotelContacts(contacts) : null,
    domain: documentDomain(process.env.PUBLIC_SITE_URL, business.domain),
    hotelName: business.name,
    booking: {
      maxRooms: readMaxRooms(database),
      processingWindow: booking.requests.processingWindow,
      timezone: business.timezone,
      responseHours: booking.requests.responseHours,
      checkIn: stayPolicy.checkIn,
      checkOut: stayPolicy.checkOut,
      linkExtraDays: booking.guestPage.linkExtraDays,
    },
  });
}

/** Снимок значений только использованных полей: старой редакции чужие значения не нужны */
function snapshotValues(body: DocBody, values: DocumentFieldValues): string {
  const snapshot: DocumentFieldValues = {};
  for (const key of usedFields(body)) snapshot[key] = values[key] ?? "";
  return JSON.stringify(snapshot);
}

export function listSiteDocuments(database: Database.Database): SiteDocument[] {
  return (database.prepare(`SELECT * FROM site_documents ${ORDER}`).all() as DocumentRow[]).map(toDocument);
}

export function getSiteDocument(database: Database.Database, id: string): SiteDocument | null {
  const row = database.prepare("SELECT * FROM site_documents WHERE id = ?").get(id) as DocumentRow | undefined;
  return row ? toDocument(row) : null;
}

export function getSiteDocumentByRole(database: Database.Database, role: SystemDocumentRole): SiteDocument | null {
  const row = database.prepare("SELECT * FROM site_documents WHERE role = ?").get(role) as DocumentRow | undefined;
  return row ? toDocument(row) : null;
}

export function getSiteDocumentBySlug(database: Database.Database, slug: string): SiteDocument | null {
  const row = database.prepare("SELECT * FROM site_documents WHERE slug = ?").get(slug) as DocumentRow | undefined;
  return row ? toDocument(row) : null;
}

export function getEdition(database: Database.Database, id: number): DocumentEdition | null {
  const row = database.prepare("SELECT * FROM document_editions WHERE id = ?").get(id) as EditionRow | undefined;
  return row ? toEdition(row) : null;
}

/** История документа: сначала новые. Перенесённая редакция из PDF встаёт по своей дате, а не по времени переноса */
export function listEditions(database: Database.Database, documentId: string): DocumentEdition[] {
  return (database.prepare("SELECT * FROM document_editions WHERE document_id = ? ORDER BY effective_date DESC, id DESC").all(documentId) as EditionRow[]).map(toEdition);
}

// ── Запись ─────────────────────────────────────────────────────────────────────────────────

export type CreateDocumentResult = { ok: true; document: SiteDocument } | { ok: false; error: "invalid_title" | "limit_reached" };

/** Свой документ: черновик в конец списка, на сайте его нет до публикации */
export function createCustomDocument(database: Database.Database, input: { title: string }, limit: number = MAX_CUSTOM_DOCUMENTS): CreateDocumentResult {
  const title = parseDocumentTitle(input.title);
  if (title === null) return { ok: false, error: "invalid_title" };
  return database
    .transaction((): CreateDocumentResult => {
      const count = database.prepare("SELECT COUNT(*) FROM site_documents WHERE role IS NULL").pluck().get() as number;
      if (count >= limit) return { ok: false, error: "limit_reached" };
      const id = newSiteDocumentId();
      insertCustomDocument(database, id, title);
      return { ok: true, document: getSiteDocument(database, id) as SiteDocument };
    })
    .immediate();
}

function insertCustomDocument(database: Database.Database, id: string, title: string): void {
  const next = database.prepare("SELECT COALESCE(MAX(sort_order), -1) + 1 FROM site_documents").pluck().get() as number;
  database.prepare("INSERT INTO site_documents (id, draft_title, draft_body, sort_order) VALUES (?, ?, ?, ?)").run(id, title, serializeBody(emptyBody()), next);
}

/** Только для переноса старых PDF: без лимита, текста из файла ещё нет */
export function insertCustomDocumentForHandoff(database: Database.Database, title: string): string {
  const id = newSiteDocumentId();
  insertCustomDocument(database, id, parseDocumentTitle(title) ?? "Документ");
  return id;
}

export interface DraftPatch {
  /** Системный документ названия не меняет: поле игнорируется */
  title?: string;
  summary?: string;
  body?: DocBody;
}

export type DraftResult = { ok: true; document: SiteDocument } | { ok: false; error: "not_found" | "stale" | "invalid_title" };

/** Сохранить черновик. Сайт не меняется. Ничего не изменилось — записи нет, версия не растёт */
export function updateDraft(database: Database.Database, id: string, expectedRevision: number, patch: DraftPatch): DraftResult {
  return database
    .transaction((): DraftResult => {
      const row = database.prepare("SELECT * FROM site_documents WHERE id = ?").get(id) as DocumentRow | undefined;
      if (!row) return { ok: false, error: "not_found" };
      if (row.revision !== expectedRevision) return { ok: false, error: "stale" };
      let title = row.draft_title;
      if (patch.title !== undefined && !row.role) {
        title = parseDocumentTitle(patch.title);
        if (title === null) return { ok: false, error: "invalid_title" };
      }
      const summary = patch.summary ?? row.draft_summary;
      const body = patch.body ? serializeBody(patch.body) : row.draft_body;
      if (title === row.draft_title && summary === row.draft_summary && body === row.draft_body) return { ok: true, document: toDocument(row) };
      database
        .prepare(`UPDATE site_documents SET draft_title = ?, draft_summary = ?, draft_body = ?, revision = revision + 1, updated_at = ${NOW} WHERE id = ?`)
        .run(title, summary, body, id);
      return { ok: true, document: getSiteDocument(database, id) as SiteDocument };
    })
    .immediate();
}

export type PublishResult =
  | { ok: true; document: SiteDocument; edition: DocumentEdition }
  | { ok: false; error: "not_found" | "stale" | "no_changes" | "unknown_edition" | "already_current" }
  | { ok: false; error: "publish_blocked"; blocks: PublishBlock[] };

export interface PublishOptions {
  unsupportedChars: (text: string) => string[];
  /** Дата отеля; параметр — для проверок */
  today?: string;
}

function slugFor(database: Database.Database, row: DocumentRow, title: string): string {
  if (row.slug) return row.slug;
  const taken = database.prepare("SELECT 1 FROM site_documents WHERE slug = ? AND id <> ?");
  const retired = database.prepare("SELECT 1 FROM document_retired_slugs WHERE slug = ?");
  return uniqueSlug(
    slugify(title, "document"),
    (candidate) => candidate === DOCUMENT_PREVIEW_SEGMENT || taken.get(candidate, row.id) !== undefined || retired.get(candidate) !== undefined
  );
}

/** Демо-текст, которого владелец не касался: его можно заменить, ничего не потеряв */
const isUntouchedSeed = (row: Pick<DocumentRow, "role" | "draft_body">): boolean => row.role !== null && row.draft_body === serializeBody(roleSeedBody(row.role));

function insertEdition(
  database: Database.Database,
  input: { documentId: string; title: string; summary: string; body: string; fieldValues: string; effectiveDate: string; origin: EditionOrigin; restoredFrom?: number | null; publishedAt?: string }
): number {
  const result = database
    .prepare(
      `INSERT INTO document_editions (document_id, title, summary, body, field_values, effective_date, origin, restored_from, published_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, COALESCE(?, ${NOW}))`
    )
    .run(input.documentId, input.title, input.summary, input.body, input.fieldValues, input.effectiveDate, input.origin, input.restoredFrom ?? null, input.publishedAt ?? null);
  return Number(result.lastInsertRowid);
}

/**
 * Опубликовать черновик: новая редакция от сегодняшней даты отеля становится действующей. Проверки и запись — под блокировкой, по
 * текущим значениям полей: реквизиты могли очистить в другой вкладке. Адрес своего документа назначается здесь и больше не меняется.
 */
export function publishDocument(database: Database.Database, id: string, expectedRevision: number, options: PublishOptions): PublishResult {
  return database
    .transaction((): PublishResult => {
      const row = database.prepare("SELECT * FROM site_documents WHERE id = ?").get(id) as DocumentRow | undefined;
      if (!row) return { ok: false, error: "not_found" };
      if (row.revision !== expectedRevision) return { ok: false, error: "stale" };
      const doc = toDocument(row);
      const values = readDocumentFieldValues(database);
      const blocks = publishBlocks({ title: doc.title, summary: doc.summary, body: doc.body, values, unsupportedChars: options.unsupportedChars });
      if (blocks.length > 0) return { ok: false, error: "publish_blocked", blocks };
      const current = row.current_edition_id === null ? null : (getEdition(database, row.current_edition_id) as DocumentEdition);
      if (current && current.title === doc.title && current.summary === doc.summary && current.bodyJson === serializeBody(doc.body)) {
        return { ok: false, error: "no_changes" };
      }
      const editionId = insertEdition(database, {
        documentId: id,
        title: doc.title,
        summary: doc.summary,
        body: serializeBody(doc.body),
        fieldValues: snapshotValues(doc.body, values),
        effectiveDate: options.today ?? hotelToday(),
        origin: "published",
      });
      database
        .prepare(`UPDATE site_documents SET current_edition_id = ?, slug = ?, revision = revision + 1, updated_at = ${NOW} WHERE id = ?`)
        .run(editionId, slugFor(database, row, doc.title), id);
      return { ok: true, document: getSiteDocument(database, id) as SiteDocument, edition: getEdition(database, editionId) as DocumentEdition };
    })
    .immediate();
}

/**
 * Вернуть старую редакцию: новая редакция с тем же текстом, сегодняшней датой и ссылкой на источник, проверки те же. Черновик с
 * настоящими правками не теряется; черновик без правок следует за действующей редакцией, иначе следующая публикация молча вернула бы
 * прежний текст.
 */
export function restoreEdition(database: Database.Database, id: string, expectedRevision: number, editionId: number, options: PublishOptions): PublishResult {
  return database
    .transaction((): PublishResult => {
      const row = database.prepare("SELECT * FROM site_documents WHERE id = ?").get(id) as DocumentRow | undefined;
      if (!row) return { ok: false, error: "not_found" };
      if (row.revision !== expectedRevision) return { ok: false, error: "stale" };
      const source = getEdition(database, editionId);
      if (!source || source.documentId !== id) return { ok: false, error: "unknown_edition" };
      if (row.current_edition_id === editionId) return { ok: false, error: "already_current" };
      const title = row.role ? systemDocument(row.role).title : source.title;
      const values = readDocumentFieldValues(database);
      const blocks = publishBlocks({ title, summary: source.summary, body: source.body, values, unsupportedChars: options.unsupportedChars });
      if (blocks.length > 0) return { ok: false, error: "publish_blocked", blocks };

      const current = row.current_edition_id === null ? null : (getEdition(database, row.current_edition_id) as DocumentEdition);
      const draftUntouched = current
        ? (row.role || row.draft_title === current.title) && row.draft_summary === current.summary && row.draft_body === current.bodyJson
        : isBodyEmpty(parseBody(row.draft_body)) || isUntouchedSeed(row);

      const newId = insertEdition(database, {
        documentId: id,
        title,
        summary: source.summary,
        body: serializeBody(source.body),
        fieldValues: snapshotValues(source.body, values),
        effectiveDate: options.today ?? hotelToday(),
        origin: "restored",
        restoredFrom: editionId,
      });
      const draft = draftUntouched
        ? { title: row.role ? row.draft_title : title, summary: source.summary, body: serializeBody(source.body) }
        : { title: row.draft_title, summary: row.draft_summary, body: row.draft_body };
      database
        .prepare(
          `UPDATE site_documents SET current_edition_id = ?, slug = ?, draft_title = ?, draft_summary = ?, draft_body = ?, revision = revision + 1, updated_at = ${NOW} WHERE id = ?`
        )
        .run(newId, slugFor(database, row, title), draft.title, draft.summary, draft.body, id);
      return { ok: true, document: getSiteDocument(database, id) as SiteDocument, edition: getEdition(database, newId) as DocumentEdition };
    })
    .immediate();
}

export type EditionDraftResult = { ok: true; document: SiteDocument } | { ok: false; error: "not_found" | "stale" | "unknown_edition" };

/** Взять текст редакции в черновик, не публикуя: сайт не меняется. Так проверяют и правят машинный текст из старого PDF */
export function copyEditionToDraft(database: Database.Database, id: string, expectedRevision: number, editionId: number): EditionDraftResult {
  return database
    .transaction((): EditionDraftResult => {
      const row = database.prepare("SELECT * FROM site_documents WHERE id = ?").get(id) as DocumentRow | undefined;
      if (!row) return { ok: false, error: "not_found" };
      if (row.revision !== expectedRevision) return { ok: false, error: "stale" };
      const source = getEdition(database, editionId);
      if (!source || source.documentId !== id) return { ok: false, error: "unknown_edition" };
      database
        .prepare(`UPDATE site_documents SET draft_title = ?, draft_summary = ?, draft_body = ?, revision = revision + 1, updated_at = ${NOW} WHERE id = ?`)
        .run(row.role ? row.draft_title : source.title, source.summary, serializeBody(source.body), id);
      return { ok: true, document: getSiteDocument(database, id) as SiteDocument };
    })
    .immediate();
}

export type DocumentActionResult = { ok: true } | { ok: false; error: "not_found" | "stale" | "system_document" };

/** Скрыть или показать свой документ: на сайте сразу, редакции и черновик не меняются. Системный скрыть нельзя */
export function setDocumentHidden(database: Database.Database, id: string, expectedRevision: number, hidden: boolean): DocumentActionResult {
  return database
    .transaction((): DocumentActionResult => {
      const row = database.prepare("SELECT role, revision, is_hidden FROM site_documents WHERE id = ?").get(id) as Pick<DocumentRow, "role" | "revision" | "is_hidden"> | undefined;
      if (!row) return { ok: false, error: "not_found" };
      if (row.role) return { ok: false, error: "system_document" };
      if (row.revision !== expectedRevision) return { ok: false, error: "stale" };
      if ((row.is_hidden === 1) === hidden) return { ok: true };
      database.prepare(`UPDATE site_documents SET is_hidden = ?, revision = revision + 1, updated_at = ${NOW} WHERE id = ?`).run(hidden ? 1 : 0, id);
      return { ok: true };
    })
    .immediate();
}

/** Удалить свой документ вместе с редакциями. Системный удалить нельзя (и триггер не даст) */
export function deleteCustomDocument(database: Database.Database, id: string, expectedRevision: number): DocumentActionResult {
  return database
    .transaction((): DocumentActionResult => {
      const row = database.prepare("SELECT role, revision, slug FROM site_documents WHERE id = ?").get(id) as Pick<DocumentRow, "role" | "revision" | "slug"> | undefined;
      if (!row) return { ok: false, error: "not_found" };
      if (row.role) return { ok: false, error: "system_document" };
      if (row.revision !== expectedRevision) return { ok: false, error: "stale" };
      if (row.slug) database.prepare("INSERT OR IGNORE INTO document_retired_slugs (slug) VALUES (?)").run(row.slug);
      database.prepare("UPDATE site_documents SET current_edition_id = NULL WHERE id = ?").run(id);
      database.prepare("DELETE FROM document_editions WHERE document_id = ?").run(id);
      database.prepare("DELETE FROM site_documents WHERE id = ?").run(id);
      return { ok: true };
    })
    .immediate();
}

export type ReorderDocumentsResult = { ok: true } | { ok: false; error: "stale" | "invalid_order" };

/** Новый порядок всех документов. `expected` — порядок, который видел владелец; должен совпасть с текущим целиком */
export function reorderSiteDocuments(database: Database.Database, expected: string[], order: string[]): ReorderDocumentsResult {
  return database
    .transaction((): ReorderDocumentsResult => {
      const current = database.prepare(`SELECT id FROM site_documents ${ORDER}`).pluck().all() as string[];
      if (current.length !== expected.length || current.some((id, index) => id !== expected[index])) return { ok: false, error: "stale" };
      if (order.length !== current.length || new Set(order).size !== order.length || order.some((id) => !current.includes(id))) {
        return { ok: false, error: "invalid_order" };
      }
      const set = database.prepare("UPDATE site_documents SET sort_order = ? WHERE id = ?");
      order.forEach((id, index) => set.run(index, id));
      return { ok: true };
    })
    .immediate();
}

// ── Перенос ────────────────────────────────────────────────────────────────────────────────

/** Системный документ при переносе. Значения полей пишутся снимком в редакцию */
export function insertSystemDocumentForHandoff(
  database: Database.Database,
  input: { role: SystemDocumentRole; sortOrder: number; body: DocBody; publish: { effectiveDate: string; values: DocumentFieldValues } | null }
): void {
  const { role, sortOrder, body, publish } = input;
  const { slug, title } = systemDocument(role);
  const id = newSiteDocumentId();
  database.prepare("INSERT INTO site_documents (id, role, slug, sort_order, draft_body) VALUES (?, ?, ?, ?, ?)").run(id, role, slug, sortOrder, serializeBody(body));
  if (!publish) return;
  const editionId = insertEdition(database, {
    documentId: id,
    title,
    summary: "",
    body: serializeBody(body),
    fieldValues: snapshotValues(body, publish.values),
    effectiveDate: publish.effectiveDate,
    origin: "seed",
  });
  database.prepare("UPDATE site_documents SET current_edition_id = ? WHERE id = ?").run(editionId, id);
}

/**
 * Текст старого PDF в историю документа. Действующая редакция не меняется. В черновик он идёт, только если там нечего терять и нечего
 * показывать: пустой черновик своего документа или нетронутый демо-текст системного, который ещё не на сайте (реальный отель).
 */
export function insertLegacyPdfEdition(database: Database.Database, input: { documentId: string; title: string; body: DocBody; effectiveDate: string; publishedAt: string }): number {
  const editionId = insertEdition(database, {
    documentId: input.documentId,
    title: input.title,
    summary: "",
    body: serializeBody(input.body),
    fieldValues: "{}",
    effectiveDate: input.effectiveDate,
    origin: "legacy_pdf",
    publishedAt: input.publishedAt,
  });
  const row = database.prepare("SELECT * FROM site_documents WHERE id = ?").get(input.documentId) as DocumentRow;
  const replaceable = row.role === null ? row.draft_body === serializeBody(emptyBody()) : row.current_edition_id === null && isUntouchedSeed(row);
  if (replaceable) {
    database.prepare(`UPDATE site_documents SET draft_body = ?, revision = revision + 1, updated_at = ${NOW} WHERE id = ?`).run(serializeBody(input.body), input.documentId);
  }
  return editionId;
}
