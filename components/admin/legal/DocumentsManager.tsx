"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { FieldProblem } from "@/components/ui/FieldProblem";
import { DragHandle, useDragReorder } from "@/components/admin/services/reorder";
import { dangerButton, fieldClass, primaryButton, secondaryButton, sendJson } from "@/components/admin/rooms/roomAdmin";
import { MAX_CUSTOM_DOCUMENTS, parseDocumentTitle } from "@/lib/documentFile";
import { useFieldValidation } from "@/lib/useFieldValidation";
import type { AdminDocumentRow } from "@/lib/siteDocuments";

type Failure = Record<string, unknown>;

const FALLBACK: Record<string, string> = {
  stale: "Документы уже изменили — в другой вкладке или другой администратор. Ваше действие не выполнено: обновите страницу и повторите.",
  not_found: "Такого документа уже нет — его удалили в другой вкладке. Обновите страницу.",
  invalid_title: "Название — от 1 до 120 символов.",
  limit_reached: `Своих документов уже ${MAX_CUSTOM_DOCUMENTS} — это предел. Удалите ненужный и повторите.`,
  invalid_order: "Порядок не принят. Обновите страницу и повторите.",
  system_document: "Системный документ нельзя скрыть или удалить.",
};

const failText = (data: Failure): string =>
  typeof data.message === "string" && data.message ? data.message : (FALLBACK[String(data.error)] ?? "Не удалось выполнить действие. Попробуйте ещё раз.");

function statusOf(doc: AdminDocumentRow): { text: string; tone: string } {
  if (doc.isHidden) return { text: "Скрыт с сайта", tone: "text-amber-900" };
  if (doc.empty) return { text: "Пусто, на сайте его нет", tone: "text-amber-900" };
  if (!doc.published) return { text: "Черновик, на сайте его нет", tone: "text-amber-900" };
  return { text: "Опубликован", tone: "text-green-800" };
}

/**
 * Список документов: пять системных и свои документы отеля. Порядок — общий, он же на сайте. Текст правится на странице документа; здесь
 * только состав, показ своих и предупреждения. Правила — на сервере (lib/db/siteDocuments.ts): каждое действие несёт версию документа.
 */
export function DocumentsManager({ documents }: { documents: AdminDocumentRow[] }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [refreshing, startRefresh] = useTransition();
  const [message, setMessage] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [stale, setStale] = useState(false);
  const [title, setTitle] = useState("");
  const [deleting, setDeleting] = useState<string | null>(null);

  const frozen = busy || refreshing || stale;
  const customCount = documents.filter((doc) => !doc.isSystem).length;
  const full = customCount >= MAX_CUSTOM_DOCUMENTS;

  const drag = useDragReorder({
    listId: "site-documents",
    ids: documents.map((doc) => doc.id),
    disabled: frozen,
    onReorder: (next) => void run(() => sendJson("/api/admin/legal-documents/order", "PUT", { expected: documents.map((doc) => doc.id), order: next }), "Порядок документов изменён."),
  });

  async function run(request: () => Promise<{ status: number; data: Failure } | null>, okText: string, onOk?: (data: Failure) => void): Promise<void> {
    setBusy(true);
    setMessage(null);
    try {
      const res = await request();
      if (!res) return;
      if (res.status < 200 || res.status >= 300) {
        if (res.data.error === "stale") setStale(true);
        setMessage({ kind: "error", text: failText(res.data) });
        return;
      }
      setMessage({ kind: "ok", text: okText });
      onOk?.(res.data);
      startRefresh(() => router.refresh());
    } catch {
      setMessage({ kind: "error", text: "Нет связи с сервером. Попробуйте ещё раз." });
    } finally {
      setBusy(false);
    }
  }

  const validation = useFieldValidation();
  const titleProblem = parseDocumentTitle(title) === null ? FALLBACK.invalid_title : undefined;

  function add() {
    if (!validation.submit({ title: titleProblem }, ["title"], () => "doc-title")) return;
    void run(
      () => sendJson("/api/admin/legal-documents", "POST", { title }),
      "Документ добавлен: заполните текст и опубликуйте его.",
      (data) => {
        setTitle("");
        validation.reset();
        router.push(`/admin/legal/documents/${String(data.id)}`);
      }
    );
  }

  return (
    <section aria-labelledby="documents-heading" className="flex flex-col gap-4">
      <div>
        <h2 id="documents-heading" className="text-xl font-semibold">
          Документы
        </h2>
        <p className="mt-1 max-w-3xl text-sm opacity-60">
          Пять системных документов есть всегда: на них ссылаются подвал и форма заявки. PDF для гостей собирается из текста сам, загружать файлы не нужно.
        </p>
      </div>

      <div aria-live="polite" className="min-h-5">
        {message && <p className={message.kind === "error" ? "text-sm text-red-700" : "text-sm opacity-70"}>{message.text}</p>}
        {stale && (
          <button type="button" onClick={() => window.location.reload()} className={`${secondaryButton} mt-2`}>
            Обновить страницу
          </button>
        )}
      </div>

      <ul className="flex flex-col gap-3">
        {documents.map((doc, index) => {
          const status = statusOf(doc);
          return (
            <li key={doc.id} {...drag.rowProps(doc.id)} className={`flex flex-col gap-3 rounded-2xl bg-card p-4 shadow-sm md:p-5 ${drag.rowClass(doc.id)}`}>
              <div className="flex min-w-0 items-start gap-2">
                <DragHandle label={doc.title} props={drag.handleProps(doc.id)} />
                <span className="mt-2 w-5 shrink-0 text-xs tabular-nums opacity-50">{index + 1}</span>
                <div className="min-w-0 flex-1">
                  <p className="break-words font-medium">
                    <Link href={`/admin/legal/documents/${doc.id}`} className="underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent">
                      {doc.title}
                    </Link>
                  </p>
                  {doc.summary && <p className="mt-0.5 break-words text-sm opacity-70">{doc.summary}</p>}
                  <p className="mt-1 text-xs">
                    <span className={`font-medium ${status.tone}`}>{status.text}</span>
                    {doc.editionLine && <span className="opacity-60"> · {doc.editionLine}</span>}
                    {doc.hasChanges && doc.published && <span className="font-medium text-amber-900"> · Есть неопубликованные правки</span>}
                    {doc.isSystem && <span className="opacity-60"> · Системный</span>}
                  </p>
                  {doc.missing.length > 0 && (
                    <p className="mt-1 text-sm text-amber-900">
                      Не заполнено: {doc.missing.join(", ")}.
                      {doc.missingLinks.map((link) => (
                        <a key={link.href} href={link.href} className="ml-2 underline underline-offset-2">
                          {link.label}
                        </a>
                      ))}
                    </p>
                  )}
                  {doc.legacyProblem && <p className="mt-1 text-sm text-amber-900">Текст старого PDF не перенесён автоматически. Откройте документ: там ссылка на исходный файл.</p>}
                  {doc.wasPublishedPdf && <p className="mt-1 text-sm font-medium text-amber-900">Старый PDF был на сайте. Проверьте текст и опубликуйте, иначе документа на сайте нет.</p>}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-x-3 gap-y-2 md:pl-[3.25rem]">
                <Link href={`/admin/legal/documents/${doc.id}`} className={secondaryButton}>
                  Изменить<span className="sr-only"> «{doc.title}»</span>
                </Link>
                {!doc.isSystem && (
                  <>
                    <button
                      type="button"
                      disabled={frozen}
                      className={secondaryButton}
                      onClick={() =>
                        void run(
                          () => sendJson(`/api/admin/legal-documents/${doc.id}`, "PATCH", { revision: doc.revision, isHidden: !doc.isHidden }),
                          doc.isHidden ? "Документ снова на сайте." : "Документ скрыт с сайта."
                        )
                      }
                    >
                      {doc.isHidden ? "Показать на сайте" : "Скрыть с сайта"}
                      <span className="sr-only"> «{doc.title}»</span>
                    </button>
                    <button type="button" disabled={frozen} className={secondaryButton} onClick={() => setDeleting(doc.id)}>
                      Удалить…<span className="sr-only"> «{doc.title}»</span>
                    </button>
                  </>
                )}
              </div>

              {deleting === doc.id && (
                <div role="alertdialog" aria-label="Подтверждение удаления" className="flex flex-col gap-3 rounded-xl border border-red-200 bg-red-50 p-4 md:ml-[3.25rem]">
                  <p className="text-sm text-red-900">Удалить «{doc.title}» насовсем? Текст и вся история редакций будут удалены, восстановить их нельзя. Документ пропадёт с сайта.</p>
                  <div className="flex flex-wrap gap-3">
                    <button
                      type="button"
                      disabled={frozen}
                      className={dangerButton}
                      onClick={() =>
                        void run(() => sendJson(`/api/admin/legal-documents/${doc.id}?revision=${doc.revision}`, "DELETE"), `Документ «${doc.title}» удалён.`, () => setDeleting(null))
                      }
                    >
                      Да, удалить
                    </button>
                    <button type="button" disabled={frozen} className={secondaryButton} onClick={() => setDeleting(null)}>
                      Отмена
                    </button>
                  </div>
                </div>
              )}
            </li>
          );
        })}
      </ul>

      <form
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          if (!frozen && !full) add();
        }}
        className="flex flex-col gap-3 rounded-2xl bg-card p-5 shadow-sm md:p-6"
      >
        <h3 className="text-base font-semibold">Добавить свой документ</h3>
        <fieldset disabled={frozen || full} className="grid min-w-0 gap-3 md:grid-cols-[minmax(0,1fr)_auto] md:items-end">
          <div className="flex min-w-0 flex-col gap-1.5">
            <label htmlFor="doc-title" className="text-sm font-medium">
              Название
            </label>
            <input
              id="doc-title"
              value={title}
              maxLength={160}
              onChange={(event) => setTitle(event.target.value)}
              onBlur={() => validation.touch("title")}
              aria-invalid={validation.invalid("title", titleProblem)}
              aria-describedby="doc-title-problem"
              autoComplete="off"
              className={fieldClass}
            />
            <FieldProblem id="doc-title-problem" text={validation.checked("title") ? titleProblem : undefined} />
          </div>
          <button type="submit" className={primaryButton}>
            Добавить
          </button>
        </fieldset>
        {full && <p className="text-sm text-amber-900">Своих документов уже {MAX_CUSTOM_DOCUMENTS} — это предел. Удалите ненужный, чтобы добавить новый.</p>}
      </form>
    </section>
  );
}
