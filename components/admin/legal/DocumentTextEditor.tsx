"use client";

import Bold from "@tiptap/extension-bold";
import { BulletList, ListItem } from "@tiptap/extension-list";
import Heading from "@tiptap/extension-heading";
import Link from "@tiptap/extension-link";
import { Node, mergeAttributes, type JSONContent } from "@tiptap/core";
import { Fragment, Slice, type Schema } from "@tiptap/pm/model";
import { EditorContent, useEditor, useEditorState } from "@tiptap/react";
import Document from "@tiptap/extension-document";
import Paragraph from "@tiptap/extension-paragraph";
import Text from "@tiptap/extension-text";
import { Dropcursor, Gapcursor, UndoRedo } from "@tiptap/extensions";
import { useId, useRef, useState } from "react";
import { fieldClass, primaryButton, secondaryButton } from "@/components/admin/rooms/roomAdmin";
import { isBodyEmpty, safeDocumentHref, type DocBody } from "@/lib/documentBody";
import { isDocumentFieldKey, type DocumentFieldKey } from "@/lib/documentFields";
import { cleanPastedHtml, plainTextToBlocks } from "@/lib/documentPaste";

export interface EditorField {
  key: DocumentFieldKey;
  label: string;
  value: string;
}

/** Поле-подстановка: неделимая плашка с названием. Значение подставляет сайт, в тексте хранится только ключ */
const FieldToken = Node.create<{ fields: EditorField[] }>({
  name: "field",
  group: "inline",
  inline: true,
  atom: true,
  selectable: true,
  addOptions() {
    return { fields: [] };
  },
  addAttributes() {
    return {
      key: {
        default: null,
        parseHTML: (element) => element.getAttribute("data-field"),
        renderHTML: (attributes) => ({ "data-field": attributes.key }),
      },
    };
  },
  parseHTML() {
    return [{ tag: "span[data-field]" }];
  },
  renderHTML({ node, HTMLAttributes }) {
    const field = this.options.fields.find((item) => item.key === node.attrs.key);
    const missing = !field?.value.trim();
    return [
      "span",
      mergeAttributes(HTMLAttributes, {
        class: missing ? "rounded bg-red-100 px-1 text-red-900 outline outline-1 outline-red-300" : "rounded bg-accent-soft px-1",
        title: missing ? "Не заполнено" : field?.value,
      }),
      field?.label ?? String(node.attrs.key),
    ];
  },
  renderText({ node }) {
    return this.options.fields.find((item) => item.key === node.attrs.key)?.value ?? "";
  },
});

/** Заголовки из Word и с сайтов: первый и второй уровень — «Заголовок», остальные — «Подзаголовок» */
const DocumentHeading = Heading.extend({
  parseHTML() {
    return [
      { tag: "h1", attrs: { level: 2 } },
      { tag: "h2", attrs: { level: 2 } },
      { tag: "h3", attrs: { level: 3 } },
      { tag: "h4", attrs: { level: 3 } },
      { tag: "h5", attrs: { level: 3 } },
      { tag: "h6", attrs: { level: 3 } },
    ];
  },
});

/**
 * Пункт списка — одна строка, вложенности нет: иначе редактор показывал бы то, что сервер сплющит. Tab поэтому не вкладывает пункт, а уводит
 * фокус из редактора, как и должен на обычной странице.
 */
const DocumentListItem = ListItem.extend({
  content: "paragraph",
  addKeyboardShortcuts() {
    return {
      Enter: () => this.editor.commands.splitListItem(this.name),
      "Shift-Tab": () => this.editor.commands.liftListItem(this.name),
    };
  },
});

/** Простой текст из PDF и других программ: строки склеиваются в абзацы, маркеры становятся списком */
function plainTextSlice(text: string, schema: Schema): Slice {
  const blocks = plainTextToBlocks(text).filter((block) => block.type !== "bulletList" || block.content.length > 0);
  if (blocks.length === 0) return Slice.empty;
  return new Slice(Fragment.fromJSON(schema, blocks), 0, 0);
}

function ToolButton({ label, active, disabled, onClick }: { label: string; active?: boolean; disabled?: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-pressed={active}
      disabled={disabled}
      // Выделение в тексте остаётся на месте: команда применяется к нему
      onMouseDown={(event) => event.preventDefault()}
      onClick={onClick}
      className={`min-h-11 rounded-lg border px-3 text-sm transition disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${
        active ? "border-accent bg-accent-soft font-semibold" : "border-black/10 hover:bg-accent-soft/60"
      }`}
    >
      {label}
    </button>
  );
}

/**
 * Простой редактор документа: заголовок, подзаголовок, абзац, список, жирный, ссылка и поля-подстановки. Схема закрыта: всё остальное при
 * вставке из Word или PDF отбрасывается, текст остаётся. Окончательно состав проверяет сервер (normalizeBody). Загружается только на
 * экране документа (`next/dynamic`), поэтому в бандл сайта не попадает.
 */
export function DocumentTextEditor({ body, fields, disabled, onChange }: { body: DocBody; fields: EditorField[]; disabled: boolean; onChange: (body: JSONContent) => void }) {
  const labelId = useId();
  const linkInputId = useId();
  const [linkOpen, setLinkOpen] = useState(false);
  const [linkValue, setLinkValue] = useState("");
  const [linkProblem, setLinkProblem] = useState<string | null>(null);
  const [fieldsOpen, setFieldsOpen] = useState(false);
  const fieldsButton = useRef<HTMLButtonElement>(null);

  const editor = useEditor({
    immediatelyRender: false,
    editable: !disabled,
    extensions: [
      Document,
      Paragraph,
      Text,
      DocumentHeading.configure({ levels: [2, 3] }),
      BulletList,
      DocumentListItem,
      Bold,
      Link.configure({ openOnClick: false, autolink: false, protocols: ["http", "https", "mailto", "tel"], isAllowedUri: (url) => safeDocumentHref(url) !== null, HTMLAttributes: { rel: null, target: null, class: "underline" } }),
      UndoRedo,
      Dropcursor,
      Gapcursor,
      FieldToken.configure({ fields }),
    ],
    // У пустого документа нет абзаца: без него команды панели не работают, редактор создаст его сам
    content: isBodyEmpty(body) ? undefined : (body as JSONContent),
    editorProps: {
      attributes: {
        class:
          "min-h-[24rem] rounded-b-xl border border-t-0 border-black/10 bg-background px-4 py-3 text-base leading-relaxed outline-none focus:border-accent " +
          "[&_h2]:mt-6 [&_h2]:text-xl [&_h2]:font-semibold [&_h2:first-child]:mt-0 [&_h3]:mt-4 [&_h3]:text-base [&_h3]:font-semibold [&_p]:mt-3 [&_p:first-child]:mt-0 " +
          "[&_ul]:mt-2 [&_ul]:list-disc [&_ul]:pl-5 [&_li>p]:mt-1 [&_strong]:font-semibold",
        role: "textbox",
        "aria-multiline": "true",
        "aria-labelledby": labelId,
      },
      transformPastedHTML: (html) => cleanPastedHtml(html),
      clipboardTextParser: (text, _context, _plain, view) => plainTextSlice(text, view.state.schema),
    },
    onUpdate: ({ editor: current }) => onChange(current.getJSON()),
  });

  const state = useEditorState({
    editor,
    selector: ({ editor: current }) => ({
      h2: current?.isActive("heading", { level: 2 }) ?? false,
      h3: current?.isActive("heading", { level: 3 }) ?? false,
      paragraph: (current?.isActive("paragraph") && !current?.isActive("bulletList")) ?? false,
      list: current?.isActive("bulletList") ?? false,
      bold: current?.isActive("bold") ?? false,
      link: current?.isActive("link") ?? false,
    }),
  });

  function openLink() {
    if (!editor) return;
    setLinkValue((editor.getAttributes("link").href as string | undefined) ?? "");
    setLinkProblem(null);
    setLinkOpen(true);
  }

  function applyLink() {
    if (!editor) return;
    if (!linkValue.trim()) {
      editor.chain().focus().extendMarkRange("link").unsetLink().run();
      setLinkOpen(false);
      return;
    }
    const href = safeDocumentHref(linkValue);
    if (!href) {
      setLinkProblem("Адрес должен начинаться с https://, http://, mailto:, tel: или / (страница сайта).");
      return;
    }
    if (editor.state.selection.empty && !editor.isActive("link")) {
      setLinkProblem("Сначала выделите в тексте слова для ссылки.");
      return;
    }
    editor.chain().focus().extendMarkRange("link").setLink({ href }).run();
    setLinkOpen(false);
  }

  function insertField(key: DocumentFieldKey) {
    if (!editor || !isDocumentFieldKey(key)) return;
    editor.chain().focus().insertContent({ type: "field", attrs: { key } }).run();
    setFieldsOpen(false);
  }

  return (
    <div>
      <p id={labelId} className="mb-1.5 text-sm font-medium">
        Текст документа
      </p>
      <div role="toolbar" aria-label="Оформление текста" className="flex flex-wrap items-center gap-2 rounded-t-xl border border-black/10 bg-card p-2">
        <ToolButton label="Заголовок" active={state?.h2} disabled={disabled} onClick={() => editor?.chain().focus().setNode("heading", { level: 2 }).run()} />
        <ToolButton label="Подзаголовок" active={state?.h3} disabled={disabled} onClick={() => editor?.chain().focus().setNode("heading", { level: 3 }).run()} />
        <ToolButton label="Абзац" active={state?.paragraph} disabled={disabled} onClick={() => editor?.chain().focus().setParagraph().run()} />
        <ToolButton label="Список" active={state?.list} disabled={disabled} onClick={() => editor?.chain().focus().toggleBulletList().run()} />
        <ToolButton label="Жирный" active={state?.bold} disabled={disabled} onClick={() => editor?.chain().focus().toggleBold().run()} />
        <ToolButton label="Ссылка" active={state?.link} disabled={disabled} onClick={openLink} />
        <div className="relative">
          <button
            ref={fieldsButton}
            type="button"
            aria-expanded={fieldsOpen}
            aria-haspopup="true"
            disabled={disabled}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => setFieldsOpen((open) => !open)}
            onKeyDown={(event) => {
              if (event.key === "Escape") setFieldsOpen(false);
            }}
            className="min-h-11 rounded-lg border border-black/10 px-3 text-sm font-medium transition hover:bg-accent-soft/60 disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          >
            Вставить поле
          </button>
          {fieldsOpen && (
            <ul
              onKeyDown={(event) => {
                if (event.key === "Escape") {
                  setFieldsOpen(false);
                  fieldsButton.current?.focus();
                }
              }}
              className="absolute left-0 top-full z-20 mt-1 max-h-80 w-72 max-w-[calc(100vw-3rem)] overflow-y-auto rounded-xl border border-black/10 bg-card p-1 shadow-lg"
            >
              {fields.map((field) => (
                <li key={field.key}>
                  <button
                    type="button"
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => insertField(field.key)}
                    className="flex min-h-11 w-full flex-col items-start rounded-lg px-3 py-1.5 text-left hover:bg-accent-soft/60 focus-visible:outline-2 focus-visible:outline-accent"
                  >
                    <span className="text-sm font-medium">{field.label}</span>
                    <span className={`break-all text-xs ${field.value.trim() ? "opacity-60" : "font-medium text-red-700"}`}>{field.value.trim() || "Не заполнено"}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      {linkOpen && (
        <div className="border-x border-black/10 bg-card p-3">
          <label htmlFor={linkInputId} className="text-sm font-medium">
            Адрес ссылки
          </label>
          <div className="mt-1.5 flex flex-col gap-2 sm:flex-row">
            <input
              id={linkInputId}
              value={linkValue}
              autoFocus
              onChange={(event) => setLinkValue(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  applyLink();
                }
                if (event.key === "Escape") setLinkOpen(false);
              }}
              placeholder="https://"
              aria-invalid={Boolean(linkProblem)}
              aria-describedby={`${linkInputId}-hint`}
              className={fieldClass}
            />
            <div className="flex gap-2">
              <button type="button" className={primaryButton} onClick={applyLink}>
                Применить
              </button>
              <button type="button" className={secondaryButton} onClick={() => setLinkOpen(false)}>
                Отмена
              </button>
            </div>
          </div>
          <p id={`${linkInputId}-hint`} className={`mt-1.5 text-xs ${linkProblem ? "text-red-700" : "opacity-60"}`}>
            {linkProblem ?? "Пустой адрес убирает ссылку."}
          </p>
        </div>
      )}

      {editor ? <EditorContent editor={editor} /> : <div className="min-h-[24rem] rounded-b-xl border border-t-0 border-black/10 bg-background" aria-hidden />}
    </div>
  );
}
