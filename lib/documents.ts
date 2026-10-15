import { createHash } from "node:crypto";
import { db } from "@/lib/db";
import {
  createDocument,
  deleteDocument,
  getDocumentMeta,
  getPublishedDocumentByPurpose,
  listDocuments,
  listPublishedDocuments,
  readDocumentFile,
  readPublishedDocumentHead,
  reorderDocuments,
  replaceDocumentFile,
  updateDocument,
  type CreateResult,
  type DeleteResult,
  type DocumentFile,
  type DocumentMeta,
  type DocumentPatch,
  type ReorderResult,
  type ReplaceResult,
  type UpdateResult,
} from "@/lib/db/documents";
import { documentUrl } from "@/lib/documentFile";

/**
 * PDF-документы для сайта и админки. Серверные компоненты и ручки зовут эти функции; запись и
 * правила — lib/db/documents.ts. Списки несут только метаданные: содержимое файлов читает лишь
 * выдача (readPublished / readAdmin ниже).
 *
 * Публичная страница документов собирается на каждый запрос (/guests — force-dynamic), поэтому
 * сброс кеша страниц после записи не нужен: скрытый или удалённый документ пропадает из списка
 * и из ссылки «Полные правила проживания →» сразу.
 */

/** Опубликованные документы для списка на сайте: название, размер, адрес файла */
export interface PublicDocument {
  id: string;
  title: string;
  bytes: number;
  href: string;
}

const toPublic = (doc: DocumentMeta): PublicDocument => ({ id: doc.id, title: doc.title, bytes: doc.bytes, href: documentUrl(doc.id) });

export function getPublishedDocuments(): PublicDocument[] {
  return listPublishedDocuments(db).map(toPublic);
}

/**
 * Документ «Правила проживания» для ссылки «Полные правила проживания →»: только назначенный
 * и опубликованный. Скрыт или не назначен — null, ссылки нет; по названию файла документ не ищется.
 */
export function getStayRulesDocument(): PublicDocument | null {
  const doc = getPublishedDocumentByPurpose(db, "stay_rules");
  return doc ? toPublic(doc) : null;
}

export const getAllDocuments = (): DocumentMeta[] => listDocuments(db);
export const getDocument = (id: string): DocumentMeta | null => getDocumentMeta(db, id);

/** Публичная выдача, шаг 1: существует ли опубликованный документ и каков хэш его файла (без чтения файла) */
export const readPublishedHead = (id: string): { sha256: string } | null => readPublishedDocumentHead(db, id);
/** Публичная выдача, шаг 2: файл опубликованного документа; скрытого для неё нет */
export const readPublishedFile = (id: string): DocumentFile | null => readDocumentFile(db, id, true);
/** Админский просмотр: файл любого документа, скрытого тоже */
export const readAdminFile = (id: string): DocumentFile | null => readDocumentFile(db, id, false);

export const sha256Of = (data: Buffer): string => createHash("sha256").update(data).digest("hex");

export const addDocument = (title: string, content: Buffer): CreateResult =>
  createDocument(db, { title, content, sha256: sha256Of(content) });
export const changeDocument = (id: string, revision: number, patch: DocumentPatch): UpdateResult => updateDocument(db, id, revision, patch);
export const replaceDocument = (id: string, revision: number, content: Buffer): ReplaceResult =>
  replaceDocumentFile(db, id, revision, { content, sha256: sha256Of(content) });
export const removeDocument = (id: string, revision: number): DeleteResult => deleteDocument(db, id, revision);
export const orderDocuments = (expected: string[], order: string[]): ReorderResult => reorderDocuments(db, expected, order);
export const countDocuments = (): number => listDocuments(db).length;
