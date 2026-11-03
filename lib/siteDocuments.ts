import { siteConfig } from "@/config/site.config";
import { db } from "@/lib/db";
import { readRequestAcceptance } from "@/lib/db/bookings";
import { readLegalDetails } from "@/lib/db/legalDetails";
import {
  copyEditionToDraft,
  createCustomDocument,
  deleteCustomDocument,
  getEdition,
  getSiteDocument,
  getSiteDocumentByRole,
  getSiteDocumentBySlug,
  listEditions,
  listSiteDocuments,
  publishDocument,
  readDocumentFieldValues,
  reorderSiteDocuments,
  restoreEdition,
  setDocumentHidden,
  updateDraft,
  type CreateDocumentResult,
  type DocumentActionResult,
  type DocumentEdition,
  type DraftPatch,
  type DraftResult,
  type EditionDraftResult,
  type EditionOrigin,
  type PublishResult,
  type ReorderDocumentsResult,
  type SiteDocument,
} from "@/lib/db/siteDocuments";
import { editionLabel, findBracketsInText, isBodyEmpty, missingFields, resolveBody, serializeBody, usedFields, type DocBody, type ResolvedBlock } from "@/lib/documentBody";
import { DOCUMENT_FIELDS, documentFieldLabel, type DocumentFieldKey, type DocumentFieldValues } from "@/lib/documentFields";
import { CONSENT_ROLES, parseAcceptance, type AcceptedDocument, type AcceptedEditions, type ConsentDocuments, type ConsentRole, type RequestDocumentsView } from "@/lib/documentAcceptance";
import { documentAcceptanceHref, documentHref, documentPdfHref, GUESTS_DOCUMENTS_HREF, systemDocument, type SystemDocumentRole } from "@/lib/documentPaths";
import type { DocumentPdfInput } from "@/lib/documentPdf";
import { publishBlocks, publishBlockText } from "@/lib/documentPublish";
import { unsupportedPdfChars } from "@/lib/documentFont";
import { DEMO_PLAQUE, documentAdminNotesFor, roleSeedNotice } from "@/lib/documentSeeds";
import { getAvailableSections } from "@/lib/siteSections";
import type { BreadcrumbItem } from "@/components/layout/Breadcrumbs";

/**
 * Документы для сайта и админки. Серверные компоненты и ручки зовут эти функции; запись и правила — lib/db/siteDocuments.ts.
 *
 * Действующая редакция показывается с текущими значениями полей (реквизиты правят в одном месте, документы обновляются сами); поле,
 * очищенное после публикации, берётся из снимка редакции, поэтому на сайте нет пустоты. Старая редакция — только из своего снимка.
 */

export interface DocumentPageView {
  id: string;
  role: SystemDocumentRole | null;
  slug: string | null;
  title: string;
  summary: string;
  /** «Редакция от …»; у черновика её ещё нет */
  editionLine: string | null;
  blocks: ResolvedBlock[];
  /** Плашка и заметка демо-режима; вне демо — null */
  demo: { plaque: string; notice?: string } | null;
}

export interface PublicDocumentListItem {
  id: string;
  role: SystemDocumentRole | null;
  slug: string;
  title: string;
  summary: string;
  editionLine: string;
  href: string;
}

export const getDocumentFieldValues = (): DocumentFieldValues => readDocumentFieldValues(db);

const demoOf = (role: SystemDocumentRole | null): DocumentPageView["demo"] =>
  siteConfig.demoStubs.enabled ? { plaque: DEMO_PLAQUE, ...(role ? { notice: roleSeedNotice(role) } : {}) } : null;

/**
 * Текущее значение, если заполнено, иначе значение из снимка редакции. Кроме КПП у ИП: у ИП его нет вовсе, значение из снимка смешало бы
 * реквизиты двух организаций (в админке при этом «Не заполнено: КПП»).
 */
function liveValues(edition: DocumentEdition, live: DocumentFieldValues): DocumentFieldValues {
  const merged: DocumentFieldValues = { ...edition.fieldValues };
  if (readLegalDetails(db)?.form === "entrepreneur") delete merged.kpp;
  for (const key of usedFields(edition.body)) {
    // Значение со скобкой или символом вне шрифта PDF внесли после публикации: публикацию оно бы не прошло, на сайт и в PDF идёт проверенное значение редакции
    if (live[key]?.trim() && findBracketsInText(live[key]).length === 0 && unsupportedPdfChars(live[key]).length === 0) merged[key] = live[key];
  }
  return merged;
}

/** Документ, который видит гость: есть действующая редакция с текстом и он не скрыт */
function publicEdition(doc: SiteDocument | null): { doc: SiteDocument; edition: DocumentEdition } | null {
  if (!doc || doc.isHidden || doc.currentEditionId === null || !doc.slug) return null;
  const edition = getEdition(db, doc.currentEditionId);
  if (!edition || isBodyEmpty(edition.body)) return null;
  return { doc, edition };
}

function pageView(doc: SiteDocument, edition: DocumentEdition, values: DocumentFieldValues): DocumentPageView {
  return {
    id: doc.id,
    role: doc.role,
    slug: doc.slug,
    title: edition.title,
    summary: edition.summary,
    editionLine: editionLabel(edition.effectiveDate),
    blocks: resolveBody(edition.body, values),
    demo: demoOf(doc.role),
  };
}

/** Страница документа по адресу; null — 404 (нет, не опубликован, пуст, скрыт) */
export function getPublicDocumentView(slug: string): DocumentPageView | null {
  const found = publicEdition(getSiteDocumentBySlug(db, slug));
  if (!found) return null;
  return pageView(found.doc, found.edition, liveValues(found.edition, readDocumentFieldValues(db)));
}

/** Документы на сайте в порядке владельца: список на «Гостям», подвал, «Другие документы» */
export function getPublicDocuments(): PublicDocumentListItem[] {
  return listSiteDocuments(db).flatMap((doc) => {
    const found = publicEdition(doc);
    if (!found) return [];
    const slug = doc.slug as string;
    return [
      {
        id: doc.id,
        role: doc.role,
        slug,
        title: found.edition.title,
        summary: found.edition.summary,
        editionLine: editionLabel(found.edition.effectiveDate),
        href: documentHref(slug),
      },
    ];
  });
}

/** Крошки страницы документа: «Гостям» ведёт к разделу документов; раздел выключен — этого звена нет */
export function documentBreadcrumbs(title: string): BreadcrumbItem[] {
  const guests = getAvailableSections().find((section) => section.key === "guests");
  return [{ label: "Главная", href: "/" }, ...(guests ? [{ label: guests.label, href: GUESTS_DOCUMENTS_HREF }] : []), { label: title }];
}

/** Системный документ на сайте; не опубликован — null, ссылки на него не выводятся */
export function getPublicSystemDocument(role: SystemDocumentRole): PublicDocumentListItem | null {
  const doc = getSiteDocumentByRole(db, role);
  return doc ? (getPublicDocuments().find((item) => item.id === doc.id) ?? null) : null;
}

/** Документы у галочек формы заявки. null — хотя бы один не на сайте: гостю не с чем соглашаться, форма не открывается */
export function getBookingConsentDocuments(): ConsentDocuments | null {
  const documents = {} as ConsentDocuments;
  for (const role of CONSENT_ROLES) {
    const found = publicEdition(getSiteDocumentByRole(db, role));
    if (!found) return null;
    documents[role] = { role, editionId: found.edition.id, title: found.edition.title, editionLine: editionLabel(found.edition.effectiveDate), href: documentHref(found.doc.slug as string) };
  }
  return documents;
}

/** Названия документов, из-за которых форма заявки закрыта: предупреждение в админке */
export const unpublishedConsentDocuments = (): string[] => CONSENT_ROLES.filter((role) => !publicEdition(getSiteDocumentByRole(db, role))).map((role) => systemDocument(role).title);

export type ConsentCheck =
  | { ok: true; acceptance: string | null }
  | { ok: false; error: "documents_unavailable" }
  | { ok: false; error: "documents_changed"; documents: ConsentDocuments; changed: ConsentRole[] };

/**
 * Согласие гостя при приёме заявки. Вызывается внутри транзакции записи заявки (createGuestRequest, lib/requestWrites.ts): публикация идёт
 * под той же блокировкой, поэтому записанная редакция — действующая на момент записи заявки, и это та, что показана гостю. На новую
 * редакцию запись не заменяется: её гость не видел. `accepted` null — вкладка, открытая до этапа 3: заявка без записи.
 */
export function checkGuestConsent(accepted: AcceptedEditions | null): ConsentCheck {
  const documents = getBookingConsentDocuments();
  if (!documents) return { ok: false, error: "documents_unavailable" };
  if (!accepted) return { ok: true, acceptance: null };
  const changed = CONSENT_ROLES.filter((role) => documents[role].editionId !== accepted[role]);
  if (changed.length > 0) return { ok: false, error: "documents_changed", documents, changed };
  const live = readDocumentFieldValues(db);
  const record: AcceptedDocument[] = CONSENT_ROLES.map((role) => {
    const editionId = documents[role].editionId;
    return { role, editionId, fieldValues: liveValues(getEdition(db, editionId) as DocumentEdition, live) };
  });
  return { ok: true, acceptance: JSON.stringify(record) };
}

/** Блок «Документы» в карточке заявки. null — заявка администратора: согласия гость на сайте не давал, утверждать обратное нельзя */
export function getRequestDocuments(requestId: number, source: "guest" | "admin"): RequestDocumentsView | null {
  const raw = readRequestAcceptance(requestId);
  if (raw === null) return source === "guest" ? { state: "before_tracking" } : null;
  const record = parseAcceptance(raw);
  const documents = (record ?? []).flatMap(({ editionId }) => {
    const edition = getEdition(db, editionId);
    return edition ? [{ title: edition.title, editionLine: editionLabel(edition.effectiveDate), href: documentAcceptanceHref(edition.documentId, requestId) }] : [];
  });
  return record && documents.length === record.length ? { state: "accepted", documents } : { state: "unreadable" };
}

/** Куда ведёт старый адрес PDF `/documents/<id>.pdf`: на PDF документа, если он на сайте, иначе к списку; null — такого файла не было */
export function legacyPdfTarget(legacyId: string): string | null {
  const row = db.prepare("SELECT document_id FROM document_legacy_files WHERE legacy_document_id = ?").get(legacyId) as { document_id: string | null } | undefined;
  if (!row) return null;
  const found = row.document_id ? publicEdition(getSiteDocument(db, row.document_id)) : null;
  return found ? documentPdfHref(found.doc.slug as string) : "/guests";
}

export interface DocumentPreview {
  view: DocumentPageView;
  /** Подпись над страницей: что это за версия */
  caption: string;
  missing: string[];
}

/** Незаполненное поле в предпросмотре видно: на сайт такой текст не попадёт, публикация заблокирована */
function previewValues(body: DocBody, live: DocumentFieldValues): DocumentFieldValues {
  const values: DocumentFieldValues = { ...live };
  for (const key of missingFields(body, live)) values[key] = `(не заполнено: ${documentFieldLabel(key)})`;
  return values;
}

/** Предпросмотр: черновик с текущими значениями или старая редакция со своим снимком. null — нет такого документа или редакции */
export function getDocumentPreview(id: string, editionId?: number): DocumentPreview | null {
  const doc = getSiteDocument(db, id);
  if (!doc) return null;
  if (editionId !== undefined) {
    const edition = getEdition(db, editionId);
    if (!edition || edition.documentId !== id) return null;
    return { view: pageView(doc, edition, edition.fieldValues), caption: `Просмотр редакции: ${editionLabel(edition.effectiveDate)}. Значения полей — на момент публикации.`, missing: [] };
  }
  const live = readDocumentFieldValues(db);
  return {
    view: {
      id: doc.id,
      role: doc.role,
      slug: doc.slug,
      title: doc.title,
      summary: doc.summary,
      editionLine: null,
      blocks: resolveBody(doc.body, previewValues(doc.body, live)),
      demo: demoOf(doc.role),
    },
    caption: "Предпросмотр черновика. Гости его не видят, пока документ не опубликован.",
    missing: missingFields(doc.body, live).map(documentFieldLabel),
  };
}

/** Редакция, с которой согласился гость по заявке, с теми значениями полей. null — у этой заявки нет такого документа */
export function getAcceptedDocumentPreview(id: string, requestId: number): DocumentPreview | null {
  const doc = getSiteDocument(db, id);
  if (!doc) return null;
  for (const { editionId, fieldValues } of parseAcceptance(readRequestAcceptance(requestId)) ?? []) {
    const edition = getEdition(db, editionId);
    if (edition?.documentId === id) {
      return { view: pageView(doc, edition, fieldValues), caption: `С этой редакцией согласился гость по заявке №${requestId}. Значения полей — на момент согласия.`, missing: [] };
    }
  }
  return null;
}

export function documentPdfInput(view: DocumentPageView, domain: string = readDocumentFieldValues(db).domain ?? ""): DocumentPdfInput {
  return { title: view.title, editionLine: view.editionLine ?? "Черновик", demo: view.demo, blocks: view.blocks, domain };
}

// ── Админка ────────────────────────────────────────────────────────────────────────────────

export interface AdminDocumentRow {
  id: string;
  isSystem: boolean;
  title: string;
  summary: string;
  slug: string | null;
  isHidden: boolean;
  revision: number;
  published: boolean;
  editionLine: string | null;
  /** Черновик отличается от действующей редакции */
  hasChanges: boolean;
  /** Системный документ без текста: на сайте его нет */
  empty: boolean;
  /** «Не заполнено: …» — поля, использованные в черновике или действующей редакции */
  missing: string[];
  /** Где заполнить эти поля */
  missingLinks: MissingFieldLink[];
  /** Старый PDF не удалось перенести автоматически */
  legacyProblem: boolean;
  /** Документ ещё не на сайте, а его старый PDF там был */
  wasPublishedPdf: boolean;
}

export interface MissingFieldLink {
  label: string;
  href: string;
}

const LEGAL_LINK: MissingFieldLink = { label: "Открыть реквизиты", href: "/admin/legal#legal-heading" };
const CONTACTS_LINK: MissingFieldLink = { label: "Открыть контакты", href: "/admin/contacts" };
const CONTACT_FIELDS: readonly DocumentFieldKey[] = ["email", "phone", "hotel_address"];
const LEGAL_FIELDS: readonly DocumentFieldKey[] = ["name", "form", "inn", "kpp", "state_number", "legal_address"];

function missingLinks(keys: DocumentFieldKey[]): MissingFieldLink[] {
  return [...(keys.some((key) => LEGAL_FIELDS.includes(key)) ? [LEGAL_LINK] : []), ...(keys.some((key) => CONTACT_FIELDS.includes(key)) ? [CONTACTS_LINK] : [])];
}

function draftDiffers(doc: SiteDocument, current: DocumentEdition | null): boolean {
  if (!current) return !isBodyEmpty(doc.body);
  return doc.title !== current.title || doc.summary !== current.summary || serializeBody(doc.body) !== current.bodyJson;
}

const legacyFilesOf = (documentId: string): { id: string; status: string; wasPublished: boolean }[] =>
  (db.prepare("SELECT legacy_document_id AS id, status, was_published FROM document_legacy_files WHERE document_id = ?").all(documentId) as { id: string; status: string; was_published: number }[]).map((row) => ({
    id: row.id,
    status: row.status,
    wasPublished: row.was_published === 1,
  }));

export function getAdminDocumentRows(): AdminDocumentRow[] {
  const live = readDocumentFieldValues(db);
  return listSiteDocuments(db).map((doc) => {
    const current = doc.currentEditionId === null ? null : getEdition(db, doc.currentEditionId);
    const missing = new Set<DocumentFieldKey>([...missingFields(doc.body, live), ...(current ? missingFields(current.body, live) : [])]);
    const legacy = legacyFilesOf(doc.id);
    return {
      id: doc.id,
      isSystem: doc.role !== null,
      title: doc.title,
      summary: doc.summary,
      slug: doc.slug,
      isHidden: doc.isHidden,
      revision: doc.revision,
      published: current !== null,
      editionLine: current ? editionLabel(current.effectiveDate) : null,
      hasChanges: draftDiffers(doc, current),
      empty: isBodyEmpty(doc.body) && current === null,
      missing: [...missing].map(documentFieldLabel),
      missingLinks: missingLinks([...missing]),
      legacyProblem: legacy.some((file) => file.status !== "extracted" && file.status !== "pending"),
      wasPublishedPdf: current === null && legacy.some((file) => file.wasPublished),
    };
  });
}

const ORIGIN_LABELS: Record<EditionOrigin, string> = {
  seed: "Демо-текст",
  published: "Опубликована",
  restored: "Возвращена",
  legacy_pdf: "Перенесена из PDF",
};

export interface AdminEditionRow {
  id: number;
  label: string;
  /** Подпись для фраз и истории: у нескольких публикаций за день — с временем отеля */
  labelWithTime: string;
  originLabel: string;
  isCurrent: boolean;
  restoredFromLabel: string | null;
}

export interface AdminDocumentEditor {
  id: string;
  isSystem: boolean;
  title: string;
  summary: string;
  body: DocBody;
  slug: string | null;
  isHidden: boolean;
  revision: number;
  published: boolean;
  publicHref: string | null;
  hasChanges: boolean;
  editions: AdminEditionRow[];
  /** Что сейчас мешает опубликовать сохранённый черновик */
  blocks: string[];
  /** Где заполнить использованные поля без значения */
  missingLinks: MissingFieldLink[];
  /** Служебные указания отелю: «Перед запуском проверьте…» и что заменить в демо-тексте */
  notes: string[];
  fields: { key: DocumentFieldKey; label: string; value: string }[];
  legacyFiles: { id: string; status: string; wasPublished: boolean }[];
}

/** Время публикации в поясе отеля. В базе момент UTC */
function hotelTime(publishedAt: string): string {
  return new Intl.DateTimeFormat("ru-RU", { hour: "2-digit", minute: "2-digit", timeZone: siteConfig.business.timezone }).format(new Date(`${publishedAt.replace(" ", "T")}Z`));
}

function editionWithTime(edition: DocumentEdition): string {
  const label = editionLabel(edition.effectiveDate);
  return edition.origin === "published" || edition.origin === "restored" ? `${label}, ${hotelTime(edition.publishedAt)}` : label;
}

export function getAdminDocumentEditor(id: string): AdminDocumentEditor | null {
  const doc = getSiteDocument(db, id);
  if (!doc) return null;
  const live = readDocumentFieldValues(db);
  const editions = listEditions(db, id);
  const current = editions.find((edition) => edition.id === doc.currentEditionId) ?? null;
  const labels = new Map(editions.map((edition) => [edition.id, editionWithTime(edition)]));
  const blocks = publishBlocks({ title: doc.title, summary: doc.summary, body: doc.body, values: live, unsupportedChars: unsupportedPdfChars });
  return {
    id: doc.id,
    isSystem: doc.role !== null,
    title: doc.title,
    summary: doc.summary,
    body: doc.body,
    slug: doc.slug,
    isHidden: doc.isHidden,
    revision: doc.revision,
    published: current !== null,
    publicHref: current && doc.slug && !doc.isHidden ? documentHref(doc.slug) : null,
    hasChanges: draftDiffers(doc, current),
    editions: editions.map((edition) => ({
      id: edition.id,
      label: editionLabel(edition.effectiveDate),
      labelWithTime: editionWithTime(edition),
      originLabel: ORIGIN_LABELS[edition.origin],
      isCurrent: edition.id === doc.currentEditionId,
      restoredFromLabel: edition.restoredFrom === null ? null : (labels.get(edition.restoredFrom) ?? null),
    })),
    blocks: blocks.map(publishBlockText),
    missingLinks: missingLinks(missingFields(doc.body, live)),
    notes: documentAdminNotesFor(doc.role, editions.map((edition) => ({ origin: edition.origin, body: edition.bodyJson }))),
    fields: DOCUMENT_FIELDS.map(({ key, label }) => ({ key, label, value: live[key] ?? "" })),
    legacyFiles: legacyFilesOf(doc.id),
  };
}

export const addCustomDocument = (title: string): CreateDocumentResult => createCustomDocument(db, { title });
export const saveDocumentDraft = (id: string, revision: number, patch: DraftPatch): DraftResult => updateDraft(db, id, revision, patch);
export const publishSiteDocument = (id: string, revision: number): PublishResult => publishDocument(db, id, revision, { unsupportedChars: unsupportedPdfChars });
export const restoreSiteDocumentEdition = (id: string, revision: number, editionId: number): PublishResult => restoreEdition(db, id, revision, editionId, { unsupportedChars: unsupportedPdfChars });
export const takeEditionToDraft = (id: string, revision: number, editionId: number): EditionDraftResult => copyEditionToDraft(db, id, revision, editionId);
export const hideSiteDocument = (id: string, revision: number, hidden: boolean): DocumentActionResult => setDocumentHidden(db, id, revision, hidden);
export const removeSiteDocument = (id: string, revision: number): DocumentActionResult => deleteCustomDocument(db, id, revision);
export const orderSiteDocuments = (expected: string[], order: string[]): ReorderDocumentsResult => reorderSiteDocuments(db, expected, order);
