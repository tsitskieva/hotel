import type { DocBlock, DocBody, DocInline } from "@/lib/documentBody";

/**
 * Вставка текста в редактор документов и разбор текста старых PDF. Чистые функции без браузера, кроме `cleanPastedHtml` (она только в
 * браузере: разбирает HTML встроенным DOMParser). Оформление вычищает схема редактора: что в ней не описано, не вставится.
 */

/** Значок пункта. Тире — тоже, но только в начале абзаца или внутри списка: посреди абзаца это продолжение фразы («100\n— 200 рублей») */
const BULLET_MARK = /^\s*[•·▪◦‣∙●○■]\s+/;
const DASH_MARK = /^\s*[–—-]\s+/;
const NUMBERED_START = /^\s*\d+(?:\.\d+)*[.)]\s+/;
/** Короткая строка «1. Заголовок» без точки в конце: похоже на заголовок раздела */
const NUMBERED_HEADING = /^\d+\.\s+[А-ЯЁA-Z][^.!?;:]{0,90}$/u;
const STARTS_LOWER = /^[a-zа-яё(]/u;
/** Строка оборвана на полуслове: текст точно продолжается на следующей */
const ENDS_UNFINISHED = /[,\-–—]$/;

const paragraph = (text: string): DocBlock => ({ type: "paragraph", content: [{ type: "text", text }] as DocInline[] });

/**
 * Простой текст → блоки. Текст из PDF разбит на строки по ширине страницы: строка, которая явно продолжает предыдущую (начинается со
 * строчной или предыдущая оборвана запятой), склеивается с ней. В сомнении — новый абзац: список фамилий не должен слиться в одну строку,
 * а лишнюю границу абзаца владелец уберёт сам. Пустая строка — граница абзаца; маркер — пункт списка; нумерованная строка — свой абзац.
 */
export function plainTextToBlocks(text: string): DocBlock[] {
  const blocks: DocBlock[] = [];
  let current: string | null = null;
  let list: string[] = [];
  let inItem = false;

  const flushParagraph = () => {
    if (current !== null) {
      const line: string = current.trim();
      if (line) {
        blocks.push(NUMBERED_HEADING.test(line) ? { type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: line }] } : paragraph(line));
      }
      current = null;
    }
  };
  const flushList = () => {
    if (list.length > 0) {
      blocks.push({ type: "bulletList", content: list.map((item) => ({ type: "listItem", content: [paragraph(item) as { type: "paragraph"; content: DocInline[] }] })) });
      list = [];
    }
    inItem = false;
  };

  for (const raw of text.replace(/\r\n?/g, "\n").split("\n")) {
    const line = raw.replace(/\s+/g, " ").trim();
    if (!line) {
      flushParagraph();
      flushList();
      continue;
    }
    const mark = BULLET_MARK.test(raw) ? BULLET_MARK : DASH_MARK.test(raw) && (current === null || inItem) ? DASH_MARK : null;
    if (mark) {
      flushParagraph();
      list.push(line.replace(mark, ""));
      inItem = true;
      continue;
    }
    if (inItem && STARTS_LOWER.test(line)) {
      list[list.length - 1] += ` ${line}`;
      continue;
    }
    flushList();
    const continues = STARTS_LOWER.test(line) || (current !== null && ENDS_UNFINISHED.test(current));
    if (current !== null && !NUMBERED_START.test(line) && continues && !NUMBERED_HEADING.test(current)) {
      current += ` ${line}`;
    } else {
      flushParagraph();
      current = line;
    }
  }
  flushParagraph();
  flushList();
  return blocks;
}

export const plainTextToBody = (text: string): DocBody => ({ type: "doc", content: plainTextToBlocks(text) });

/** Вразрядку набранная строка («О Т Е Л Ь») в тексте из PDF: буквы одного слова снова вместе. Обычный текст не меняется */
export const collapseLetterSpacing = (text: string): string =>
  text
    .split("\n")
    .map((line) => (/^\s*(\S\s){3,}\S\s*$/.test(line) ? line.replace(/\s+/g, "") : line))
    .join("\n");

const BLOCK_TAGS = new Set(["P", "DIV", "UL", "OL", "TABLE", "H1", "H2", "H3", "H4", "H5", "H6", "BLOCKQUOTE"]);

function toRoman(value: number): string {
  const digits: [number, string][] = [[1000, "M"], [900, "CM"], [500, "D"], [400, "CD"], [100, "C"], [90, "XC"], [50, "L"], [40, "XL"], [10, "X"], [9, "IX"], [5, "V"], [4, "IV"], [1, "I"]];
  let rest = value;
  let out = "";
  for (const [size, mark] of digits) {
    while (rest >= size) {
      out += mark;
      rest -= size;
    }
  }
  return out;
}

/** Номер пункта `<ol>` так, как его показывает браузер: в тексте его нет, поэтому он дописывается */
function listLabel(type: string | null, value: number): string {
  if (type === "a" || type === "A") {
    const letter = String.fromCharCode(97 + ((value - 1) % 26));
    return `${type === "A" ? letter.toUpperCase() : letter}. `;
  }
  if (type === "i" || type === "I") return `${type === "i" ? toRoman(value).toLowerCase() : toRoman(value)}. `;
  return `${value}. `;
}

/**
 * `<ol>` → абзацы со своими номерами. Содержимое пункта выносится перед списком по порядку, поэтому вложенные списки и таблицы не теряются,
 * а номер встаёт в первый абзац пункта. `<li><p>…` не оборачивается в ещё один абзац: при разборе HTML это разорвало бы номер и текст.
 */
function flattenOrderedList(parsed: Document, ol: Element) {
  const type = ol.getAttribute("type");
  let value = Number(ol.getAttribute("start")) || 1;
  for (const child of Array.from(ol.children)) {
    if (child.tagName !== "LI") {
      ol.before(child);
      continue;
    }
    value = Number(child.getAttribute("value")) || value;
    const label = listLabel(type, value);
    value += 1;
    let labelled = false;
    let run: HTMLParagraphElement | null = null;
    const closeRun = () => {
      run = null;
    };
    for (const node of Array.from(child.childNodes)) {
      if (node.nodeType === 1 && BLOCK_TAGS.has((node as Element).tagName)) {
        closeRun();
        const element = node as Element;
        if (!labelled && (element.tagName === "P" || element.tagName === "DIV")) {
          element.prepend(label);
          labelled = true;
        }
        ol.before(element);
      } else if (node.nodeType !== 3 || (node.textContent ?? "").trim()) {
        if (!run) {
          run = parsed.createElement("p");
          if (!labelled) {
            run.append(label);
            labelled = true;
          }
          ol.before(run);
        }
        run.append(node);
      }
    }
    if (!labelled) {
      const empty = parsed.createElement("p");
      empty.append(label);
      ol.before(empty);
    }
  }
  ol.remove();
}

/**
 * HTML из буфера обмена перед разбором схемой: списки Word (абзацы MsoListParagraph) становятся настоящими. Маркер без букв и цифр (точка,
 * тире) убирается, а номер остаётся в тексте («1.1.», «а)», «IV.»): на него могут ссылаться другие пункты документа. Только в браузере.
 */
export function cleanPastedHtml(html: string): string {
  const parsed = new DOMParser().parseFromString(html, "text/html");
  parsed.querySelectorAll("style, script, meta, link, title, xml, o\\:p").forEach((node) => node.remove());

  // Таблиц в документе нет: строка становится абзацем, ячейки разделены, иначе их текст склеился бы. Изнутри наружу: вложенная таблица своими
  // строками не попадает в строки внешней
  Array.from(parsed.querySelectorAll("table"))
    .reverse()
    .forEach((table) => {
      Array.from((table as HTMLTableElement).rows).forEach((row) => {
        const cells = Array.from(row.cells)
          .map((cell) => Array.from(cell.childNodes).map((node) => (node.textContent ?? "").trim()).filter(Boolean).join(" "))
          .filter(Boolean);
        if (cells.length === 0) return;
        const paragraphNode = parsed.createElement("p");
        paragraphNode.textContent = cells.join(" — ");
        table.before(paragraphNode);
      });
      table.remove();
    });

  // Изнутри наружу: вложенный список уже стал абзацами, когда очередь доходит до внешнего
  Array.from(parsed.querySelectorAll("ol"))
    .reverse()
    .forEach((ol) => flattenOrderedList(parsed, ol));

  const HAS_NUMBER = /[\p{L}\p{N}]/u;
  const isWordItem = (el: Element | null): el is HTMLElement => !!el && el.tagName === "P" && (/MsoList/i.test(el.className) || /mso-list\s*:/i.test(el.getAttribute("style") ?? ""));
  const markerOf = (el: HTMLElement): HTMLElement | undefined =>
    Array.from(el.querySelectorAll<HTMLElement>("span")).find((span) => /mso-list\s*:\s*ignore/i.test(span.getAttribute("style") ?? ""));

  parsed.querySelectorAll("p").forEach((node) => {
    if (!node.isConnected || !isWordItem(node)) return;
    const marker = markerOf(node);
    if (!marker) return;
    const label = (marker.textContent ?? "").replace(/\s+/g, " ").trim();
    if (HAS_NUMBER.test(label)) {
      // Нумерованный пункт: остаётся абзацем со своим номером
      marker.replaceWith(`${label} `);
      return;
    }
    const list = parsed.createElement("ul");
    node.before(list);
    let item: Element | null = node;
    while (isWordItem(item)) {
      const next: Element | null = item.nextElementSibling;
      const itemMarker = markerOf(item);
      if (!itemMarker || HAS_NUMBER.test(itemMarker.textContent ?? "")) break;
      itemMarker.remove();
      const li = parsed.createElement("li");
      li.append(...Array.from(item.childNodes));
      list.append(li);
      item.remove();
      item = next;
    }
  });
  return parsed.body.innerHTML;
}
