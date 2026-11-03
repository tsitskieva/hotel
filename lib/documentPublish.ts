import { documentFieldLabel, type DocumentFieldKey, type DocumentFieldValues } from "@/lib/documentFields";
import { findBracketsInText, isBodyEmpty, missingFields, resolveBody, resolvedText, type DocBody } from "@/lib/documentBody";

/**
 * Что мешает опубликовать документ. Чистая функция: её вызывает запись (lib/db/siteDocuments.ts) под блокировкой и экран админки
 * для подсказки; решает всегда запись. Отказы собираются все сразу, чтобы владелец не исправлял их по одному.
 */

export type PublishBlock =
  | { code: "missing_title" }
  | { code: "empty_body" }
  | { code: "missing_fields"; fields: DocumentFieldKey[] }
  | { code: "brackets"; samples: string[] }
  | { code: "unsupported_chars"; chars: string[] };

export function publishBlocks(input: {
  title: string;
  summary: string;
  body: DocBody;
  values: DocumentFieldValues;
  /** Символы, которых нет в шрифте PDF (lib/documentFont.ts). Параметр: запись не зависит от шрифта и работает в проверках */
  unsupportedChars: (text: string) => string[];
}): PublishBlock[] {
  const blocks: PublishBlock[] = [];
  if (!input.title.trim()) blocks.push({ code: "missing_title" });
  if (isBodyEmpty(input.body)) blocks.push({ code: "empty_body" });
  const missing = missingFields(input.body, input.values);
  if (missing.length > 0) blocks.push({ code: "missing_fields", fields: missing });
  // Всё, что увидит гость: название, «Кратко», текст и значения полей
  const text = [input.title, input.summary, resolvedText(resolveBody(input.body, input.values))].join("\n");
  const brackets = findBracketsInText(text);
  if (brackets.length > 0) blocks.push({ code: "brackets", samples: brackets });
  const chars = input.unsupportedChars(text);
  if (chars.length > 0) blocks.push({ code: "unsupported_chars", chars });
  return blocks;
}

export function publishBlockText(block: PublishBlock): string {
  switch (block.code) {
    case "missing_title":
      return "Укажите название документа.";
    case "empty_body":
      return "Текст документа пуст.";
    case "missing_fields":
      return `Не заполнено: ${block.fields.map(documentFieldLabel).join(", ")}.`;
    case "brackets":
      return `В тексте остались заглушки в квадратных скобках: ${block.samples.join(", ")}. Замените их текстом или полем.`;
    case "unsupported_chars":
      return `Этих символов нет в шрифте PDF, замените их: ${block.chars.join(" ")}.`;
  }
}
