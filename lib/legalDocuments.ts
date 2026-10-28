import { legalDocumentsConfig } from "@/config/legal-documents.config";

/**
 * Проекты юридических документов сайта: типы содержимого, реестр адресов и разбор текста.
 * Сами тексты — студийный контент (config/legal-documents.config.ts); владелец через админку их не правит.
 *
 * Без базы и без React: страница `/legal/[slug]` подставляет в токены данные из общих источников
 * (контакты — `getHotelContacts()`, исполнитель — `getLegalDetails()`), а этот модуль только описывает форму
 * и считает ссылки. Документы — ПРОЕКТЫ демонстрационного образца: страницы несут заметный статус проекта.
 */

/** Блок документа: абзац (нумерация, если есть, — часть текста) или таблица */
export type LegalBlock =
  | { kind: "p"; text: string }
  | { kind: "table"; caption?: string; head: string[]; rows: string[][] };

export interface LegalSection {
  /** Заголовок раздела; у документа без разделов (вступление) его нет */
  heading?: string;
  blocks: LegalBlock[];
}

export interface LegalDocument {
  /** Адрес: `/legal/<slug>` */
  slug: string;
  /** Предыдущий адрес заглушки `/info/<stubSlug>` — старые ссылки ведут на документ */
  stubSlug: string;
  title: string;
  /** Короткая подпись ссылки в подвале и списке документов */
  shortTitle: string;
  /** Строка под заголовком: отель и редакция проекта */
  subtitle: string;
  /** Заметка о статусе (демонстрационный образец, что нужно заполнить до применения) */
  notice: string;
  sections: LegalSection[];
}

/** Токены, которые страница подставляет из общих источников */
export interface LegalTextContext {
  executor: string;
  address: string;
  phone: string;
  email: string;
}

export const LEGAL_DOCUMENTS: readonly LegalDocument[] = legalDocumentsConfig;

export { legalDocumentHref } from "@/lib/legalDocumentPaths";

export function findLegalDocument(slug: string): LegalDocument | null {
  return LEGAL_DOCUMENTS.find((doc) => doc.slug === slug) ?? null;
}

/** Документ, который заменил заглушку `/info/<stubSlug>`; нет — заглушка остаётся прежней */
export function legalDocumentForStub(stubSlug: string): LegalDocument | null {
  return LEGAL_DOCUMENTS.find((doc) => doc.stubSlug === stubSlug) ?? null;
}

/** `{executor}` и другие токены → значения общих источников; неизвестный токен остаётся как написан */
export function resolveLegalText(text: string, context: LegalTextContext): string {
  return text.replace(/\{(executor|address|phone|email)\}/g, (_match, key: keyof LegalTextContext) => context[key]);
}

export interface LegalTextPart {
  text: string;
  /** Поле в квадратных скобках, которое действительный оператор ещё должен заполнить */
  placeholder: boolean;
}

/** Делит строку на обычный текст и незаполненные поля `[…]`, чтобы страница выделила их */
export function splitPlaceholders(text: string): LegalTextPart[] {
  return text
    .split(/(\[[^\]]+\])/)
    .filter((part) => part !== "")
    .map((part) => ({ text: part, placeholder: /^\[[^\]]+\]$/.test(part) }));
}
