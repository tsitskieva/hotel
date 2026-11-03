import { documentFieldLabel, fieldValueInPhrase, isDocumentFieldKey, type DocumentFieldKey, type DocumentFieldValues } from "@/lib/documentFields";

/**
 * Текст документа: JSON редактора (ProseMirror) с закрытым составом. Без базы и без редактора, читают и сервер, и браузер.
 *
 * Разрешено только: абзац, заголовок (2), подзаголовок (3), список, жирный, ссылка и поле-подстановка. `normalizeBody` приводит
 * любой ввод к этому составу (браузеру сервер не верит): чужие узлы и метки отбрасываются, их текст остаётся. HTML не хранится.
 *
 * `resolveBody` — единственный путь от текста к показу: страница, предпросмотр и PDF читают один результат и разойтись не могут.
 */

/** Предел текста документа в JSON: заведомо больше длинного договора, ограничивает только порчу */
export const MAX_DOCUMENT_BODY_BYTES = 500_000;

export type DocMark = { type: "bold" } | { type: "link"; attrs: { href: string } };
export type DocInline =
  | { type: "text"; text: string; marks?: DocMark[] }
  | { type: "field"; attrs: { key: DocumentFieldKey }; marks?: DocMark[] };
export interface DocParagraph {
  type: "paragraph";
  content?: DocInline[];
}
export interface DocHeading {
  type: "heading";
  attrs: { level: 2 | 3 };
  content?: DocInline[];
}
export interface DocList {
  type: "bulletList";
  content: { type: "listItem"; content: [DocParagraph] }[];
}
export type DocBlock = DocParagraph | DocHeading | DocList;
export interface DocBody {
  type: "doc";
  content: DocBlock[];
}

export const emptyBody = (): DocBody => ({ type: "doc", content: [] });

const SAFE_PROTOCOL = /^(https?:\/\/|mailto:|tel:)/i;

/** Ссылка документа: http(s), mailto, tel или путь сайта. Остальное (`javascript:` и подобное) — null, текст остаётся без ссылки */
export function safeDocumentHref(input: unknown): string | null {
  if (typeof input !== "string") return null;
  const href = input.trim();
  // Обратная косая: браузер читает `/\evil.com` как адрес другого сайта
  if (!href || href.length > 2000 || href.includes("\\") || /[\s\p{Cc}]/u.test(href)) return null;
  if (href.startsWith("/") && !href.startsWith("//")) return href;
  return SAFE_PROTOCOL.test(href) ? href : null;
}

/** Мягкие переносы и невидимые символы Word убираются. Управляющие и любые редкие пробелы становятся обычными: узких и неразрывных пробелов нет в шрифте PDF */
const cleanText = (text: string): string => text.replace(/[\u00AD\u200B-\u200D\u2060\uFEFF]/g, "").replace(/[\p{Cc}\p{Zs}\p{Zl}\p{Zp}]/gu, " ");

function cleanMarks(raw: unknown): DocMark[] {
  if (!Array.isArray(raw)) return [];
  let bold = false;
  let href: string | null = null;
  for (const mark of raw as { type?: unknown; attrs?: { href?: unknown } }[]) {
    if (mark?.type === "bold") bold = true;
    if (mark?.type === "link") href = safeDocumentHref(mark.attrs?.href) ?? href;
  }
  // Порядок меток постоянный: две записи одного текста сравниваются как строки
  return [...(bold ? [{ type: "bold" } as const] : []), ...(href ? [{ type: "link", attrs: { href } } as const] : [])];
}

const sameMarks = (a: DocMark[] = [], b: DocMark[] = []): boolean => JSON.stringify(a) === JSON.stringify(b);

interface RawNode {
  type?: unknown;
  text?: unknown;
  attrs?: Record<string, unknown>;
  marks?: unknown;
  content?: unknown;
}

const nodes = (raw: unknown): RawNode[] => (Array.isArray(raw) ? (raw as RawNode[]).filter((node) => node && typeof node === "object") : []);

/** Содержимое строки: текст, поля; вложенные чужие узлы раскрываются, смежный текст с теми же метками склеивается */
function inlineOf(raw: unknown): DocInline[] {
  const out: DocInline[] = [];
  const walk = (list: RawNode[]) => {
    for (const node of list) {
      if (node.type === "text" && typeof node.text === "string") {
        const text = cleanText(node.text);
        if (!text) continue;
        const marks = cleanMarks(node.marks);
        const last = out.at(-1);
        if (last?.type === "text" && sameMarks(last.marks, marks)) last.text += text;
        else out.push({ type: "text", text, ...(marks.length ? { marks } : {}) });
      } else if (node.type === "field") {
        if (!isDocumentFieldKey(node.attrs?.key)) continue;
        const marks = cleanMarks(node.marks);
        out.push({ type: "field", attrs: { key: node.attrs.key }, ...(marks.length ? { marks } : {}) });
      } else if (node.type === "hardBreak") {
        walk([{ type: "text", text: " " }]);
      } else {
        walk(nodes(node.content));
      }
    }
  };
  walk(nodes(raw));
  // Пробелы по краям строки — не смысл, а след вставки
  const first = out[0];
  if (first?.type === "text") first.text = first.text.replace(/^\s+/, "");
  const last = out.at(-1);
  if (last?.type === "text") last.text = last.text.replace(/\s+$/, "");
  return out.filter((node) => node.type !== "text" || node.text !== "");
}

function isInlineNode(node: RawNode): boolean {
  return node.type === "text" || node.type === "field" || node.type === "hardBreak";
}

/** Пункты списка: у каждого одна строка. Вложенные списки и лишние абзацы становятся пунктами того же списка */
function listItemsOf(raw: unknown): DocList["content"] {
  const items: DocList["content"] = [];
  for (const item of nodes(raw)) {
    const parts = nodes(item.content);
    if (parts.length === 0 && typeof item.text === "string") parts.push(item);
    const inlineRun: RawNode[] = [];
    const flush = () => {
      const content = inlineOf(inlineRun.splice(0));
      if (content.length) items.push({ type: "listItem", content: [{ type: "paragraph", content }] });
    };
    for (const part of parts) {
      if (isInlineNode(part)) {
        inlineRun.push(part);
      } else if (part.type === "bulletList" || part.type === "orderedList") {
        flush();
        items.push(...listItemsOf(part.content));
      } else {
        flush();
        const content = inlineOf(part.content);
        if (content.length) items.push({ type: "listItem", content: [{ type: "paragraph", content }] });
      }
    }
    flush();
  }
  return items;
}

function blocksOf(raw: unknown): DocBlock[] {
  const out: DocBlock[] = [];
  const inlineRun: RawNode[] = [];
  const flush = () => {
    const content = inlineOf(inlineRun.splice(0));
    if (content.length) out.push({ type: "paragraph", content });
  };
  for (const node of nodes(raw)) {
    if (isInlineNode(node)) {
      inlineRun.push(node);
      continue;
    }
    flush();
    if (node.type === "paragraph") {
      const content = inlineOf(node.content);
      if (content.length) out.push({ type: "paragraph", content });
    } else if (node.type === "heading") {
      const content = inlineOf(node.content);
      const level = Number(node.attrs?.level) >= 3 ? 3 : 2;
      if (content.length) out.push({ type: "heading", attrs: { level }, content });
    } else if (node.type === "bulletList" || node.type === "orderedList") {
      const content = listItemsOf(node.content);
      if (content.length) out.push({ type: "bulletList", content });
    } else {
      // Цитата, таблица и другие чужие узлы: их текст остаётся абзацами
      out.push(...blocksOf(node.content));
    }
  }
  flush();
  return out;
}

/** Глубже настоящий документ не бывает. Обход рекурсивный: без предела сверхглубокое тело обрушило бы его переполнением стека */
const MAX_BODY_DEPTH = 40;

function tooDeep(raw: unknown): boolean {
  let level: unknown[] = [raw];
  for (let depth = 0; level.length > 0; depth += 1) {
    if (depth > MAX_BODY_DEPTH) return true;
    level = level.flatMap((node) => (node && typeof node === "object" && Array.isArray((node as RawNode).content) ? ((node as RawNode).content as unknown[]) : []));
  }
  return false;
}

/** Любой ввод → текст закрытого состава. null — это вообще не документ */
export function normalizeBody(raw: unknown): DocBody | null {
  if (!raw || typeof raw !== "object" || (raw as RawNode).type !== "doc" || tooDeep(raw)) return null;
  return { type: "doc", content: blocksOf((raw as RawNode).content) };
}

/** Текст из базы. Записанный проверенным кодом, поэтому разбор не падает: повреждённая строка — пустой текст */
export function parseBody(json: string): DocBody {
  try {
    return normalizeBody(JSON.parse(json)) ?? emptyBody();
  } catch {
    return emptyBody();
  }
}

export const serializeBody = (body: DocBody): string => JSON.stringify(body);
export const isBodyEmpty = (body: DocBody): boolean => body.content.length === 0;

function inlineRuns(body: DocBody): DocInline[][] {
  return body.content.flatMap((block) =>
    block.type === "bulletList" ? block.content.map((item) => item.content[0].content ?? []) : [block.content ?? []]
  );
}

/** Какие поля использованы, без повторов, в порядке появления */
export function usedFields(body: DocBody): DocumentFieldKey[] {
  const used = new Set<DocumentFieldKey>();
  for (const run of inlineRuns(body)) {
    for (const node of run) if (node.type === "field") used.add(node.attrs.key);
  }
  return [...used];
}

/** Использованные поля без значения: «Не заполнено: ИНН, …» */
export function missingFields(body: DocBody, values: DocumentFieldValues): DocumentFieldKey[] {
  return usedFields(body).filter((key) => !values[key]?.trim());
}

export const missingFieldLabels = (keys: DocumentFieldKey[]): string[] => keys.map(documentFieldLabel);

/** Квадратные скобки-заглушки в строке, незакрытые тоже: на сайте их быть не должно */
export function findBracketsInText(text: string): string[] {
  const found = new Set<string>();
  for (const match of text.matchAll(/\[[^\]\n]*\]?|\]/g)) found.add(match[0]);
  return [...found];
}

/** Скобки в самом тексте документа. Поле считается значением — скобка вокруг него тоже заглушка */
export function findBrackets(body: DocBody): string[] {
  return [...new Set(inlineRuns(body).flatMap((run) => findBracketsInText(run.map((node) => (node.type === "text" ? node.text : "…")).join(""))))];
}

export interface ResolvedSpan {
  text: string;
  bold: boolean;
  href?: string;
}

export type ResolvedBlock = { kind: "h2"; spans: ResolvedSpan[] } | { kind: "h3"; spans: ResolvedSpan[] } | { kind: "p"; spans: ResolvedSpan[] } | { kind: "ul"; items: ResolvedSpan[][] };

function spansOf(run: DocInline[] | undefined, values: DocumentFieldValues): ResolvedSpan[] {
  const spans: ResolvedSpan[] = [];
  let before = "";
  for (const node of run ?? []) {
    const text = node.type === "text" ? node.text : fieldValueInPhrase(node.attrs.key, cleanText(values[node.attrs.key] ?? ""), before);
    if (!text) continue;
    before += text;
    const bold = node.marks?.some((mark) => mark.type === "bold") ?? false;
    const href = node.marks?.find((mark): mark is Extract<DocMark, { type: "link" }> => mark.type === "link")?.attrs.href;
    const last = spans.at(-1);
    if (last && last.bold === bold && last.href === href) last.text += text;
    else spans.push({ text, bold, ...(href ? { href } : {}) });
  }
  return spans;
}

/** Текст + значения полей → что показать. Страница, предпросмотр и PDF читают только это */
export function resolveBody(body: DocBody, values: DocumentFieldValues): ResolvedBlock[] {
  const blocks: ResolvedBlock[] = [];
  for (const block of body.content) {
    if (block.type === "bulletList") {
      blocks.push({ kind: "ul", items: block.content.map((item) => spansOf(item.content[0].content, values)) });
    } else {
      const kind = block.type === "paragraph" ? "p" : block.attrs.level === 2 ? "h2" : "h3";
      blocks.push({ kind, spans: spansOf(block.content, values) } as ResolvedBlock);
    }
  }
  return blocks;
}

const spansText = (spans: ResolvedSpan[]): string => spans.map((span) => span.text).join("");

export interface DocumentOutlineItem {
  /** Номер блока в `resolveBody`: страница ставит якорь на этот заголовок */
  blockIndex: number;
  id: string;
  title: string;
  level: 2 | 3;
}

/** Оглавление: заголовки и подзаголовки по порядку. Заголовок без текста пропускается, якорь зависит только от порядка */
export function documentOutline(blocks: ResolvedBlock[]): DocumentOutlineItem[] {
  const items: DocumentOutlineItem[] = [];
  blocks.forEach((block, blockIndex) => {
    if (block.kind !== "h2" && block.kind !== "h3") return;
    const title = spansText(block.spans).trim();
    if (title) items.push({ blockIndex, id: `section-${items.length + 1}`, title, level: block.kind === "h2" ? 2 : 3 });
  });
  return items;
}

/** Текст документа строками: для проверки символов шрифта и сверки страницы с PDF */
export function resolvedText(blocks: ResolvedBlock[]): string {
  return blocks.flatMap((block) => (block.kind === "ul" ? block.items.map(spansText) : [spansText(block.spans)])).join("\n");
}

/** «Редакция от 28 октября 2026 года» из даты отеля ГГГГ-ММ-ДД */
export function editionLabel(effectiveDate: string): string {
  const date = new Intl.DateTimeFormat("ru-RU", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${effectiveDate}T00:00:00Z`));
  return `Редакция от ${date.replace(/\s*г\.?$/, " года")}`;
}
