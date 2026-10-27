"use client";

import { FieldProblem } from "@/components/ui/FieldProblem";
import { useFieldValidation } from "@/lib/useFieldValidation";
import { useRouter } from "next/navigation";
import { useRef, useState, useTransition } from "react";
import { DragHandle, useDragReorder } from "@/components/admin/services/reorder";
import { dangerButton, fieldClass, primaryButton, secondaryButton, sendJson } from "@/components/admin/rooms/roomAdmin";
import {
  DOCUMENT_PURPOSE_LABELS,
  MAX_DOCUMENTS,
  MAX_DOCUMENT_BYTES,
  MAX_DOCUMENT_TITLE,
  formatDocumentSize,
  type DocumentPurpose,
} from "@/lib/documentFile";

export interface DocumentView {
  id: string;
  title: string;
  bytes: number;
  isPublished: boolean;
  purpose: DocumentPurpose | null;
  revision: number;
  url: string;
}

type Failure = Record<string, unknown>;

const FALLBACK: Record<string, string> = {
  stale: "Документы уже изменили — в другой вкладке или другой администратор. Ваше действие не выполнено, введённое осталось в форме: обновите страницу и повторите.",
  not_found: "Такого документа уже нет — его удалили в другой вкладке. Обновите страницу.",
  invalid_title: `Название — от 1 до ${MAX_DOCUMENT_TITLE} символов.`,
  limit_reached: `Документов уже ${MAX_DOCUMENTS} — это предел. Удалите ненужный и повторите.`,
  invalid_order: "Порядок не принят. Обновите страницу и повторите.",
};

const failText = (data: Failure): string =>
  typeof data.message === "string" && data.message
    ? data.message
    : (FALLBACK[String(data.error)] ?? "Не удалось выполнить действие. Попробуйте ещё раз.");

/** Файл для отправки: заведомо негодный отсекаем до запроса (сервер всё равно проверит заново) */
function preflight(file: File): string | null {
  if (file.size === 0) return `«${file.name}»: файл пустой.`;
  if (file.size > MAX_DOCUMENT_BYTES) return `«${file.name}»: файл больше ${Math.round(MAX_DOCUMENT_BYTES / 1024 / 1024)} МБ.`;
  return null;
}

/** Отправка PDF (тело запроса — сам файл); ответ разбирается так же, как у JSON-ручек */
async function sendFile(url: string, method: "POST" | "PUT", file: File, signal: AbortSignal): Promise<{ status: number; data: Failure } | null> {
  let res: Response;
  try {
    res = await fetch(url, { method, headers: { "Content-Type": "application/pdf" }, body: file, signal });
  } catch (error) {
    if ((error as Error).name === "AbortError") return { status: 0, data: { error: "client_aborted", message: "Загрузка отменена. Прежний файл не изменён." } };
    return { status: 0, data: { error: "network", message: "Нет связи с сервером. Проверьте интернет и повторите — введённое сохранено." } };
  }
  if (res.status === 401) {
    window.location.assign("/admin/login");
    return null;
  }
  return { status: res.status, data: (await res.json().catch(() => ({}))) as Failure };
}

/**
 * PDF-документы страницы «Гостям»: добавить (название и файл), переименовать, заменить файл, показать или
 * скрыть, назначить «Правила проживания», изменить порядок, удалить с подтверждением. Правила — на сервере
 * (lib/db/documents.ts): форма лишь подсказывает. Каждое действие несёт версию документа; если документ уже
 * изменили в другой вкладке, действие не выполняется, а введённое остаётся в форме. Пока идёт запрос, список
 * заперт. Новый документ скрыт, пока его не покажут явно.
 */
export function DocumentsManager({ documents }: { documents: DocumentView[] }) {
  const router = useRouter();
  const [seen, setSeen] = useState(documents);
  const [busy, setBusy] = useState<string | null>(null);
  const [refreshing, startRefresh] = useTransition();
  const [message, setMessage] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [stale, setStale] = useState(false);

  const [title, setTitle] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [fileKey, setFileKey] = useState(0);
  const upload = useRef<AbortController | null>(null);

  const [renaming, setRenaming] = useState<{ id: string; text: string } | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);
  const [purposeConflict, setPurposeConflict] = useState<{ id: string; holderTitle: string } | null>(null);

  // Сервер прислал новый список (router.refresh после записи) — строки берутся из него, временные
  // состояния строк (переименование, подтверждение, конфликт назначения) сбрасываются
  if (seen !== documents) {
    setSeen(documents);
    setRenaming(null);
    setDeleting(null);
    setPurposeConflict(null);
  }

  const locked = busy !== null || refreshing;
  const frozen = locked || stale;
  const full = documents.length >= MAX_DOCUMENTS;

  const drag = useDragReorder({
    listId: "documents",
    ids: documents.map((doc) => doc.id),
    disabled: frozen,
    onReorder: (next) => void run("order", () => sendJson("/api/admin/documents/order", "PUT", { expected: documents.map((d) => d.id), order: next }), "Порядок документов изменён."),
  });

  /** Выполнить действие: запрос, разбор отказа, обновление списка. Список заперт на время запроса */
  async function run(
    key: string,
    request: () => Promise<{ status: number; data: Failure } | null>,
    okText: string,
    onOk?: (data: Failure) => void,
    onFail?: (res: { status: number; data: Failure }) => boolean
  ): Promise<boolean> {
    setBusy(key);
    setMessage(null);
    try {
      const res = await request();
      if (!res) return false;
      if (res.status < 200 || res.status >= 300) {
        if (onFail?.(res)) return false;
        if (res.data.error === "stale") setStale(true);
        setMessage({ kind: "error", text: failText(res.data) });
        return false;
      }
      onOk?.(res.data);
      setMessage({ kind: "ok", text: okText });
      startRefresh(() => router.refresh());
      return true;
    } catch {
      setMessage({ kind: "error", text: "Нет связи с сервером. Введённое сохранено — попробуйте ещё раз." });
      return false;
    } finally {
      setBusy(null);
    }
  }

  // Название (1–120 знаков) и PDF обязательны: поле красное после ухода из него или попытки добавить, текст — только скринридеру
  const addValidation = useFieldValidation();
  const renameValidation = useFieldValidation();
  const titleProblem = (text: string) => {
    const trimmed = text.replace(/\s+/g, " ").trim();
    return !trimmed || [...trimmed].length > MAX_DOCUMENT_TITLE ? FALLBACK.invalid_title : undefined;
  };
  const addProblems = { title: titleProblem(title), file: file ? preflight(file) ?? undefined : "Выберите PDF-файл." };

  async function add() {
    if (!addValidation.submit(addProblems, ["title", "file"], (key) => (key === "title" ? "doc-title" : "doc-file"))) return;
    if (!file) return;
    const trimmed = title.replace(/\s+/g, " ").trim();
    const controller = new AbortController();
    upload.current = controller;
    await run(
      "add",
      () => sendFile(`/api/admin/documents?title=${encodeURIComponent(trimmed)}`, "POST", file, controller.signal),
      "Документ добавлен и пока скрыт. Чтобы он появился на сайте, нажмите «Показать на сайте».",
      () => {
        setTitle("");
        setFile(null);
        setFileKey((key) => key + 1);
        addValidation.reset();
      }
    );
    upload.current = null;
  }

  async function replace(doc: DocumentView, chosen: File) {
    const problem = preflight(chosen);
    if (problem) {
      setMessage({ kind: "error", text: problem });
      return;
    }
    const controller = new AbortController();
    upload.current = controller;
    await run(`replace:${doc.id}`, () => sendFile(`/api/admin/documents/${doc.id}/file?revision=${doc.revision}`, "PUT", chosen, controller.signal), `Файл «${doc.title}» заменён. Адрес на сайте прежний, открывается новая версия.`);
    upload.current = null;
  }

  const patch = (doc: DocumentView, body: Record<string, unknown>, okText: string, onOk?: () => void, onFail?: (res: { status: number; data: Failure }) => boolean) =>
    run(`patch:${doc.id}`, () => sendJson(`/api/admin/documents/${doc.id}`, "PATCH", { revision: doc.revision, ...body }), okText, onOk, onFail);

  function changePurpose(doc: DocumentView, value: string, transfer = false) {
    const purpose = value === "" ? null : (value as DocumentPurpose);
    void patch(
      doc,
      { purpose, ...(transfer ? { transferPurpose: true } : {}) },
      purpose ? `Назначение «${DOCUMENT_PURPOSE_LABELS[purpose]}» теперь у документа «${doc.title}».` : "Назначение снято.",
      () => setPurposeConflict(null),
      (res) => {
        if (res.data.error !== "purpose_taken") return false;
        const holder = res.data.holder as { title?: string } | undefined;
        setPurposeConflict({ id: doc.id, holderTitle: holder?.title ?? "другого документа" });
        return true;
      }
    );
  }

  return (
    <section aria-labelledby="documents-heading" className="flex flex-col gap-4">
      <div>
        <h2 id="documents-heading" className="text-xl font-semibold">
          PDF-документы
        </h2>
        <p className="mt-1 max-w-3xl text-sm opacity-60">
          Показанные документы выводятся списком на странице «Гостям». Скрытый и удалённый документ по прямой ссылке отдаёт «не найдено»,
          но копии, которые гости уже скачали, отозвать нельзя. Файл — PDF до {Math.round(MAX_DOCUMENT_BYTES / 1024 / 1024)} МБ; проверяется, что это
          PDF и он не обрезан, но не его содержимое — откройте документ после загрузки и убедитесь, что он читается.
        </p>
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!frozen && !full) void add();
        }}
        noValidate
        className="flex flex-col gap-3 rounded-2xl bg-card p-5 shadow-sm md:p-6"
      >
        <h3 className="text-base font-semibold">Добавить документ</h3>
        <fieldset disabled={frozen || full} className="grid min-w-0 gap-3 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] md:items-end">
          <div className="flex min-w-0 flex-col gap-1.5">
            <label htmlFor="doc-title" className="text-sm font-medium">
              Название
            </label>
            <input
              id="doc-title"
              value={title}
              maxLength={MAX_DOCUMENT_TITLE + 40}
              onChange={(e) => setTitle(e.target.value)}
              onBlur={() => addValidation.touch("title")}
              aria-invalid={addValidation.invalid("title", addProblems.title)}
              aria-describedby="doc-title-problem"
              placeholder="Например, Условия бронирования"
              autoComplete="off"
              className={fieldClass}
            />
            <FieldProblem id="doc-title-problem" text={addValidation.checked("title") ? addProblems.title : undefined} />
          </div>
          <div className="flex min-w-0 flex-col gap-1.5">
            <label htmlFor="doc-file" className="text-sm font-medium">
              Файл PDF
            </label>
            <input
              key={fileKey}
              id="doc-file"
              type="file"
              accept="application/pdf,.pdf"
              onChange={(e) => setFile(e.target.files?.[0] ?? null)}
              onBlur={() => addValidation.touch("file")}
              aria-invalid={addValidation.invalid("file", addProblems.file)}
              aria-describedby="doc-file-problem"
              className="text-sm file:mr-3 file:rounded-lg file:border file:border-black/10 file:bg-background file:px-3 file:py-2 file:text-sm"
            />
            <FieldProblem id="doc-file-problem" text={addValidation.checked("file") ? addProblems.file : undefined} />
          </div>
          <button type="submit" className={primaryButton}>
            {busy === "add" ? "Загружаем…" : "Добавить"}
          </button>
        </fieldset>
        {busy === "add" && (
          <div>
            <button type="button" onClick={() => upload.current?.abort()} className={secondaryButton}>
              Отменить загрузку
            </button>
          </div>
        )}
        {full && <p className="text-sm text-amber-900">Документов уже {MAX_DOCUMENTS} — это предел. Удалите ненужный, чтобы добавить новый.</p>}
      </form>

      <div aria-live="polite" className="min-h-5">
        {message && <p className={message.kind === "error" ? "text-sm text-red-700" : "text-sm opacity-70"}>{message.text}</p>}
        {stale && (
          <button type="button" onClick={() => window.location.reload()} className={`${secondaryButton} mt-2`}>
            Обновить страницу
          </button>
        )}
      </div>

      <div>
        <p className="mb-2 text-sm opacity-60">
          Документов: {documents.length} из {MAX_DOCUMENTS}
        </p>
        {documents.length === 0 ? (
          <p className="rounded-2xl bg-card p-5 text-sm opacity-70 shadow-sm">Документов пока нет. Секции «Документы» на странице «Гостям» тоже нет.</p>
        ) : (
          <ul className="flex flex-col gap-3">
            {documents.map((doc, index) => {
              const rowBusy = busy !== null && busy.endsWith(doc.id);
              const editing = renaming?.id === doc.id ? renaming : null;
              return (
                <li key={doc.id} {...drag.rowProps(doc.id)} className={`flex flex-col gap-3 rounded-2xl bg-card p-4 shadow-sm md:p-5 ${drag.rowClass(doc.id)}`}>
                  <div className="flex min-w-0 items-start gap-2">
                    <DragHandle label={doc.title} props={drag.handleProps(doc.id)} />
                    <span className="mt-2 w-5 shrink-0 text-xs tabular-nums opacity-50">{index + 1}</span>
                    <div className="min-w-0 flex-1">
                      {editing ? (
                        <div className="flex flex-col gap-2 sm:flex-row">
                          <label htmlFor={`rename-${doc.id}`} className="sr-only">
                            Название документа
                          </label>
                          <input
                            id={`rename-${doc.id}`}
                            value={editing.text}
                            maxLength={MAX_DOCUMENT_TITLE + 40}
                            onChange={(e) => setRenaming({ id: doc.id, text: e.target.value })}
                            onBlur={() => renameValidation.touch("title")}
                            aria-invalid={renameValidation.invalid("title", titleProblem(editing.text))}
                            aria-describedby={`rename-${doc.id}-problem`}
                            className={fieldClass}
                            autoFocus
                          />
                          <FieldProblem id={`rename-${doc.id}-problem`} text={renameValidation.checked("title") ? titleProblem(editing.text) : undefined} />
                          <div className="flex gap-2">
                            <button
                              type="button"
                              disabled={frozen}
                              className={primaryButton}
                              onClick={() => {
                                if (!renameValidation.submit({ title: titleProblem(editing.text) }, ["title"], () => `rename-${doc.id}`)) return;
                                void patch(doc, { title: editing.text }, `Документ переименован.`, () => {
                                  setRenaming(null);
                                  renameValidation.reset();
                                });
                              }}
                            >
                              Сохранить
                            </button>
                            <button type="button" disabled={locked} className={secondaryButton} onClick={() => setRenaming(null)}>
                              Отмена
                            </button>
                          </div>
                        </div>
                      ) : (
                        <p className="break-words font-medium">{doc.title}</p>
                      )}
                      <p className="mt-1 text-xs opacity-60">
                        PDF · {formatDocumentSize(doc.bytes)} ·{" "}
                        <span className={doc.isPublished ? "font-medium text-green-800" : "font-medium text-amber-900"}>
                          {doc.isPublished ? "показан на сайте" : "скрыт"}
                        </span>
                        {rowBusy && " · выполняется…"}
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-x-4 gap-y-2 pl-0 md:pl-[3.25rem]">
                    <label className="flex items-center gap-2 text-sm">
                      <span className="opacity-70">Назначение</span>
                      <select
                        value={doc.purpose ?? ""}
                        disabled={frozen}
                        onChange={(e) => changePurpose(doc, e.target.value)}
                        aria-label={`Назначение документа «${doc.title}»`}
                        className="rounded-lg border border-black/10 bg-background px-2 py-1.5 text-sm"
                      >
                        <option value="">Обычный документ</option>
                        <option value="stay_rules">{DOCUMENT_PURPOSE_LABELS.stay_rules} («Полные правила проживания →»)</option>
                      </select>
                    </label>
                    <button
                      type="button"
                      disabled={frozen}
                      className={secondaryButton}
                      onClick={() => void patch(doc, { isPublished: !doc.isPublished }, doc.isPublished ? "Документ скрыт с сайта." : "Документ показан на сайте.")}
                    >
                      {doc.isPublished ? "Скрыть с сайта" : "Показать на сайте"}
                    </button>
                    <a href={`/api/admin/documents/${doc.id}/file`} target="_blank" rel="noopener noreferrer" className={secondaryButton}>
                      Открыть<span className="sr-only"> «{doc.title}» (PDF, новая вкладка)</span>
                    </a>
                    <label className={`${secondaryButton} cursor-pointer focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-accent ${frozen ? "pointer-events-none opacity-50" : ""}`}>
                      Заменить PDF
                      <span className="sr-only"> для «{doc.title}»</span>
                      <input
                        type="file"
                        accept="application/pdf,.pdf"
                        disabled={frozen}
                        className="sr-only"
                        onChange={(e) => {
                          const chosen = e.target.files?.[0];
                          e.target.value = "";
                          if (chosen) void replace(doc, chosen);
                        }}
                      />
                    </label>
                    {!editing && (
                      <button type="button" disabled={frozen} className={secondaryButton} onClick={() => setRenaming({ id: doc.id, text: doc.title })}>
                        Переименовать
                      </button>
                    )}
                    <button type="button" disabled={frozen} className={secondaryButton} onClick={() => setDeleting(doc.id)}>
                      Удалить…
                    </button>
                  </div>

                  {busy === `replace:${doc.id}` && (
                    <div className="md:pl-[3.25rem]">
                      <button type="button" onClick={() => upload.current?.abort()} className={secondaryButton}>
                        Отменить замену
                      </button>
                    </div>
                  )}

                  {purposeConflict?.id === doc.id && (
                    <div role="alertdialog" aria-label="Назначение уже занято" className="flex flex-col gap-3 rounded-xl border border-amber-300 bg-amber-50 p-4 md:ml-[3.25rem]">
                      <p className="text-sm text-amber-950">
                        Назначение «{DOCUMENT_PURPOSE_LABELS.stay_rules}» уже у документа «{purposeConflict.holderTitle}» (оно может быть и скрытым). У документа
                        может быть только одно такое назначение. Перенести его на «{doc.title}»? У прежнего документа назначение будет снято, он останется как есть.
                      </p>
                      <div className="flex flex-wrap gap-3">
                        <button type="button" disabled={frozen} className={primaryButton} onClick={() => changePurpose(doc, "stay_rules", true)}>
                          Перенести назначение сюда
                        </button>
                        <button type="button" disabled={locked} className={secondaryButton} onClick={() => setPurposeConflict(null)}>
                          Не переносить
                        </button>
                      </div>
                    </div>
                  )}

                  {deleting === doc.id && (
                    <div role="alertdialog" aria-label="Подтверждение удаления" className="flex flex-col gap-3 rounded-xl border border-red-200 bg-red-50 p-4 md:ml-[3.25rem]">
                      <p className="text-sm text-red-900">
                        Удалить «{doc.title}» насовсем? Файл будет удалён, восстановить его нельзя. Документ пропадёт с сайта, а прямая ссылка на него перестанет
                        открываться; уже скачанные гостями копии останутся у них.
                      </p>
                      <div className="flex flex-wrap gap-3">
                        <button
                          type="button"
                          disabled={frozen}
                          className={dangerButton}
                          onClick={() =>
                            void run(`delete:${doc.id}`, () => sendJson(`/api/admin/documents/${doc.id}?revision=${doc.revision}`, "DELETE"), `Документ «${doc.title}» удалён.`, () => setDeleting(null))
                          }
                        >
                          Да, удалить
                        </button>
                        <button type="button" disabled={locked} className={secondaryButton} onClick={() => setDeleting(null)}>
                          Отмена
                        </button>
                      </div>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </section>
  );
}
