import { documentAdminNotes, documentSeeds } from "@/config/legal-documents.config";
import { isDocumentFieldKey } from "@/lib/documentFields";
import { normalizeBody, type DocBody, type DocInline } from "@/lib/documentBody";
import type { SystemDocumentRole } from "@/lib/documentPaths";

/**
 * Демо-тексты системных документов (config/legal-documents.config.ts) в виде текста документа. Читают перенос и заметка о юристе;
 * в клиентские компоненты не импортировать: тексты попали бы в бандл.
 */

export type SeedBlock = { kind: "h2" | "h3" | "p"; text: string } | { kind: "ul"; items: string[] };

export interface DocumentSeed {
  /** Заметка о статусе рядом с плашкой «Проект документа», только в демо-режиме; в текст документа не входит */
  notice: string;
  blocks: SeedBlock[];
}

export const DEMO_PLAQUE = "Проект документа · демонстрационный образец";

function seedInline(text: string): DocInline[] {
  const parts = text.split(/\{\{([^}]*)\}\}/);
  return parts.flatMap((part, index): DocInline[] => {
    if (index % 2 === 0) return part ? [{ type: "text", text: part }] : [];
    if (!isDocumentFieldKey(part)) throw new Error(`Неизвестное поле демо-текста: {{${part}}}`);
    return [{ type: "field", attrs: { key: part } }];
  });
}

export function seedBody(blocks: SeedBlock[]): DocBody {
  const body = normalizeBody({
    type: "doc",
    content: blocks.map((block) => {
      if (block.kind === "ul") {
        return { type: "bulletList", content: block.items.map((item) => ({ type: "listItem", content: [{ type: "paragraph", content: seedInline(item) }] })) };
      }
      if (block.kind === "p") return { type: "paragraph", content: seedInline(block.text) };
      return { type: "heading", attrs: { level: block.kind === "h2" ? 2 : 3 }, content: seedInline(block.text) };
    }),
  });
  return body as DocBody;
}

export const roleSeedBody = (role: SystemDocumentRole): DocBody => seedBody(documentSeeds[role].blocks);
export const roleSeedNotice = (role: SystemDocumentRole): string => documentSeeds[role].notice;

/**
 * Служебные указания отелю в админке у документа (config/legal-documents.config.ts, гость их не видит). Публикацию не блокируют. Видны, пока
 * документ не опубликован хотя бы раз не демо-текстом: публикация демо-текста без правок и возврат демо-редакции их не снимают,
 * перенесённая и ни разу не опубликованная редакция из PDF — тоже.
 */
export function documentAdminNotesFor(role: SystemDocumentRole | null, editions: { origin: string; body: string }[]): string[] {
  if (!role) return [];
  const seed = JSON.stringify(roleSeedBody(role));
  const replaced = editions.some((edition) => (edition.origin === "published" || edition.origin === "restored") && edition.body !== seed);
  return replaced ? [] : documentAdminNotes[role];
}
