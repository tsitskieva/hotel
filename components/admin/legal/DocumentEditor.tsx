"use client";

import type { JSONContent } from "@tiptap/core";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { dangerButton, fieldClass, primaryButton, secondaryButton, sendJson } from "@/components/admin/rooms/roomAdmin";
import { documentHref, documentPreviewHref } from "@/lib/documentPaths";
import type { AdminDocumentEditor } from "@/lib/siteDocuments";

// Редактор нужен только здесь: в бандл сайта и других экранов админки не попадает
const DocumentTextEditor = dynamic(() => import("@/components/admin/legal/DocumentTextEditor").then((module) => module.DocumentTextEditor), {
  ssr: false,
  loading: () => <div className="min-h-[28rem] rounded-xl border border-black/10 bg-background" aria-hidden />,
});

const CONFIRM_TEXT = "Новая редакция начнёт действовать для новых заявок.";
const SUMMARY_MAX = 200;

type Failure = Record<string, unknown>;
type Confirm = { kind: "publish" } | { kind: "restore"; editionId: number; label: string } | { kind: "to_draft"; editionId: number; label: string };

const LEGACY_STATUS_TEXT: Record<string, string> = {
  extracted: "текст перенесён в историю редакций: возьмите его в черновик, проверьте и опубликуйте",
  no_text: "текста в файле нет (похоже на скан): наберите его здесь",
  failed: "файл не удалось прочитать; при следующем запуске сайта будет ещё попытка, а пока откройте его и перенесите текст сами",
  too_large: "файл слишком большой для автоматического переноса: откройте его и перенесите текст сами",
  pending: "текст ещё не перенесён",
};

const FALLBACK: Record<string, string> = {
  stale: "Документ уже изменили — в другой вкладке или другой администратор. Ничего не сохранено, текст остался в форме: скопируйте его и обновите страницу.",
  not_found: "Такого документа уже нет — его удалили в другой вкладке.",
  invalid_title: "Название — от 1 до 120 символов.",
  invalid_body: "Текст не принят. Обновите страницу и повторите.",
  unknown_edition: "Такой редакции нет. Обновите страницу.",
};

/** «Редакция от 28 октября…» → «редакции от 28 октября…»: для фраз вокруг названия редакции */
const editionGenitive = (label: string): string => label.replace(/^Редакция/, "редакции");

const failText = (data: Failure): string =>
  typeof data.message === "string" && data.message ? data.message : (FALLBACK[String(data.error)] ?? "Не удалось выполнить действие. Попробуйте ещё раз.");

/**
 * Документ в админке: черновик → предпросмотр → публикация, история редакций. Сохранение меняет только черновик; сайт меняет публикация
 * или возврат редакции, оба — с подтверждением. Что мешает опубликовать, решает сервер (lib/documentPublish.ts): здесь показывается ответ.
 */
export function DocumentEditor({ doc }: { doc: AdminDocumentEditor }) {
  const router = useRouter();
  const [refreshing, startRefresh] = useTransition();
  const [title, setTitle] = useState(doc.title);
  const [summary, setSummary] = useState(doc.summary);
  const bodyRef = useRef<JSONContent | null>(null);
  const [dirty, setDirty] = useState(false);
  // Номер последней правки: то, что набрали, пока шло сохранение, не считается сохранённым
  const editNumber = useRef(0);
  const revisionRef = useRef(doc.revision);
  const [busy, setBusy] = useState(false);
  const [stale, setStale] = useState(false);
  const [message, setMessage] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [serverBlocks, setServerBlocks] = useState<string[] | null>(null);
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  const [seenRevision, setSeenRevision] = useState(doc.revision);
  // Возврат редакции мог заменить черновик на сервере: экран берёт его заново, иначе следующее сохранение затёрло бы возвращённый текст
  const [reloadDraft, setReloadDraft] = useState(false);
  const [editorKey, setEditorKey] = useState(0);

  // Сервер прислал новую версию после записи: подсказка о блоках теперь считается по ней
  if (seenRevision !== doc.revision) {
    setSeenRevision(doc.revision);
    setServerBlocks(null);
    if (reloadDraft) {
      setReloadDraft(false);
      setTitle(doc.title);
      setSummary(doc.summary);
      setEditorKey((key) => key + 1);
      setDirty(false);
    }
  }

  useEffect(() => {
    revisionRef.current = doc.revision;
  }, [doc.revision]);

  // Несохранённый черновик не теряется молча при уходе со страницы: закрытие вкладки — beforeunload, а переход по ссылкам сайта (next/link)
  // его не вызывает, поэтому такие клики перехватываются. Кнопку браузера «Назад» при клиентском переходе так не перехватить
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    const guardLinks = (event: MouseEvent) => {
      const link = (event.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!link || link.target === "_blank" || link.hasAttribute("download") || link.origin !== window.location.origin) return;
      if (link.pathname === window.location.pathname) return;
      if (!window.confirm("Черновик не сохранён. Уйти и потерять правки?")) {
        event.preventDefault();
        event.stopPropagation();
      }
    };
    window.addEventListener("beforeunload", warn);
    document.addEventListener("click", guardLinks, true);
    return () => {
      window.removeEventListener("beforeunload", warn);
      document.removeEventListener("click", guardLinks, true);
    };
  }, [dirty]);

  const markEdited = () => {
    editNumber.current += 1;
    setDirty(true);
  };

  const frozen = busy || refreshing || stale;
  const blocks = serverBlocks ?? doc.blocks;

  /** Сохранить черновик, если есть что. true — на сервере теперь то, что на экране */
  async function saveDraft(): Promise<boolean> {
    if (!dirty) return true;
    const sentEdit = editNumber.current;
    const res = await sendJson(`/api/admin/legal-documents/${doc.id}`, "PATCH", {
      revision: revisionRef.current,
      ...(doc.isSystem ? {} : { title }),
      summary,
      ...(bodyRef.current ? { body: bodyRef.current } : {}),
    });
    if (!res) return false;
    if (res.status < 200 || res.status >= 300) {
      if (res.data.error === "stale") setStale(true);
      setMessage({ kind: "error", text: failText(res.data) });
      return false;
    }
    revisionRef.current = res.data.revision as number;
    if (editNumber.current === sentEdit) setDirty(false);
    return true;
  }

  async function withBusy(action: () => Promise<void>) {
    setBusy(true);
    setMessage(null);
    try {
      await action();
    } catch {
      setMessage({ kind: "error", text: "Нет связи с сервером. Текст остался в форме — попробуйте ещё раз." });
    } finally {
      setBusy(false);
    }
  }

  const refresh = () => startRefresh(() => router.refresh());

  function save() {
    void withBusy(async () => {
      if (!(await saveDraft())) return;
      setMessage({ kind: "ok", text: "Черновик сохранён. На сайте ничего не изменилось." });
      refresh();
    });
  }

  function preview() {
    // Вкладка открывается сразу, в ответ на нажатие: после ожидания сохранения браузер её заблокировал бы
    const tab = window.open("about:blank", "_blank");
    void withBusy(async () => {
      if (await saveDraft()) {
        if (tab) tab.location.href = documentPreviewHref(doc.id);
        else setMessage({ kind: "error", text: "Браузер заблокировал новую вкладку. Разрешите всплывающие окна и повторите." });
        refresh();
      } else {
        tab?.close();
      }
    });
  }

  function applyPublish(request: () => Promise<{ status: number; data: Failure } | null>, okText: string, afterOk?: () => void) {
    void withBusy(async () => {
      setConfirm(null);
      if (!(await saveDraft())) return;
      const res = await request();
      if (!res) return;
      if (res.status < 200 || res.status >= 300) {
        if (res.data.error === "stale") setStale(true);
        if (res.data.error === "publish_blocked") {
          setServerBlocks(res.data.blocks as string[]);
          setMessage({ kind: "error", text: "Не опубликовано: исправьте то, что указано ниже." });
          return;
        }
        setMessage({ kind: "error", text: failText(res.data) });
        return;
      }
      revisionRef.current = res.data.revision as number;
      setServerBlocks(null);
      setMessage({ kind: "ok", text: okText });
      afterOk?.();
      refresh();
    });
  }

  function confirmed() {
    if (!confirm) return;
    if (confirm.kind === "publish") {
      applyPublish(() => sendJson(`/api/admin/legal-documents/${doc.id}/publish`, "POST", { revision: revisionRef.current }), "Документ опубликован: новая редакция действует.");
    } else if (confirm.kind === "to_draft") {
      const { editionId, label } = confirm;
      void withBusy(async () => {
        setConfirm(null);
        const res = await sendJson(`/api/admin/legal-documents/${doc.id}/to-draft`, "POST", { revision: revisionRef.current, editionId });
        if (!res) return;
        if (res.status < 200 || res.status >= 300) {
          if (res.data.error === "stale") setStale(true);
          setMessage({ kind: "error", text: failText(res.data) });
          return;
        }
        revisionRef.current = res.data.revision as number;
        bodyRef.current = null;
        setReloadDraft(true);
        setMessage({ kind: "ok", text: `Текст ${editionGenitive(label)} в черновике. На сайте ничего не изменилось: проверьте текст и опубликуйте.` });
        refresh();
      });
    } else {
      const { editionId, label } = confirm;
      applyPublish(
        () => sendJson(`/api/admin/legal-documents/${doc.id}/restore`, "POST", { revision: revisionRef.current, editionId }),
        `Возвращён текст ${editionGenitive(label)}. Создана новая редакция от сегодняшнего дня.`,
        () => {
          bodyRef.current = null;
          setReloadDraft(true);
        }
      );
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <div>
        <Link href="/admin/legal" className="text-sm underline underline-offset-4 opacity-70 hover:opacity-100">
          ← Реквизиты и документы
        </Link>
        <h1 className="mt-2 break-words text-3xl font-semibold">{doc.isSystem ? doc.title : title.trim() || "Документ без названия"}</h1>
        <p className="mt-1 text-sm opacity-60">
          {doc.isSystem ? "Системный документ: название и адрес закреплены." : "Свой документ отеля."}
          {doc.publicHref && (
            <>
              {" "}
              <a href={doc.publicHref} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2">
                Открыть на сайте<span className="sr-only"> (откроется в новой вкладке)</span>
              </a>
            </>
          )}
          {!doc.publicHref && doc.slug && !doc.published && ` Адрес после публикации: ${documentHref(doc.slug)}.`}
        </p>
      </div>

      {doc.notes.length > 0 && (
        <div role="note" className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950">
          <p className="font-medium">Перед запуском, на сайте этого не видно:</p>
          <ul className="mt-1 list-disc space-y-1 pl-5">
            {doc.notes.map((note) => (
              <li key={note}>{note}</li>
            ))}
          </ul>
        </div>
      )}

      {doc.legacyFiles.length > 0 && (
        <div className="rounded-xl border border-black/10 bg-card px-4 py-3 text-sm">
          <p className="font-medium">Исходный PDF</p>
          <ul className="mt-1 flex flex-col gap-1">
            {doc.legacyFiles.map((file, index) => (
              <li key={file.id}>
                <a href={`/api/admin/documents/${file.id}/file`} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2">
                  Открыть файл {doc.legacyFiles.length > 1 ? index + 1 : ""}
                  <span className="sr-only"> (PDF, откроется в новой вкладке)</span>
                </a>
                <span className={file.status === "extracted" ? "opacity-60" : "text-amber-900"}> · {LEGACY_STATUS_TEXT[file.status]}</span>
                {file.wasPublished && !doc.published && <span className="font-medium text-amber-900"> · этот PDF был на сайте: документ появится там снова после публикации</span>}
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="grid gap-4 rounded-2xl bg-card p-5 shadow-sm md:p-6">
        {!doc.isSystem && (
          <div className="flex min-w-0 flex-col gap-1.5">
            <label htmlFor="document-title" className="text-sm font-medium">
              Название
            </label>
            <input
              id="document-title"
              value={title}
              maxLength={160}
              disabled={frozen}
              onChange={(event) => {
                setTitle(event.target.value);
                markEdited();
              }}
              className={fieldClass}
            />
          </div>
        )}
        <div className="flex min-w-0 flex-col gap-1.5">
          <label htmlFor="document-summary" className="text-sm font-medium">
            Кратко о документе <span className="font-normal opacity-60">(необязательно)</span>
          </label>
          <input
            id="document-summary"
            value={summary}
            maxLength={SUMMARY_MAX}
            disabled={frozen}
            onChange={(event) => {
              setSummary(event.target.value);
              markEdited();
            }}
            className={fieldClass}
          />
        </div>
        <DocumentTextEditor
          key={editorKey}
          body={doc.body}
          fields={doc.fields}
          disabled={stale}
          onChange={(body) => {
            bodyRef.current = body;
            markEdited();
          }}
        />
      </div>

      {blocks.length > 0 && (
        <div role="status" className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950">
          <p className="font-medium">Пока нельзя опубликовать:</p>
          <ul className="mt-1 list-disc pl-5">
            {blocks.map((block) => (
              <li key={block}>{block}</li>
            ))}
          </ul>
          {doc.missingLinks.length > 0 && (
            <p className="mt-2 flex flex-wrap gap-x-4">
              {doc.missingLinks.map((link) => (
                <a key={link.href} href={link.href} className="underline underline-offset-2">
                  {link.label}
                </a>
              ))}
            </p>
          )}
          {dirty && <p className="mt-1 opacity-70">Подсказка относится к сохранённому черновику.</p>}
        </div>
      )}

      <div aria-live="polite" className="min-h-5">
        {message && <p className={message.kind === "error" ? "text-sm text-red-700" : "text-sm opacity-70"}>{message.text}</p>}
        {stale && (
          <button type="button" onClick={() => window.location.reload()} className={`${secondaryButton} mt-2`}>
            Обновить страницу
          </button>
        )}
      </div>

      <div className="flex flex-wrap gap-3">
        <button type="button" disabled={frozen} className={secondaryButton} onClick={save}>
          {dirty ? "Сохранить черновик" : "Черновик сохранён"}
        </button>
        <button type="button" disabled={frozen} className={secondaryButton} onClick={preview}>
          Предпросмотр<span className="sr-only"> (откроется в новой вкладке)</span>
        </button>
        <button type="button" disabled={frozen} className={primaryButton} onClick={() => setConfirm({ kind: "publish" })}>
          Опубликовать
        </button>
      </div>

      {confirm && (
        <div role="alertdialog" aria-label="Подтверждение публикации" className="flex flex-col gap-3 rounded-xl border border-amber-300 bg-amber-50 p-4">
          <p className="text-sm text-amber-950">
            {confirm.kind === "restore" && <>Вернуть текст {editionGenitive(confirm.label)}. </>}
            {confirm.kind === "to_draft" ? <>Заменить черновик текстом {editionGenitive(confirm.label)}? Несохранённые и неопубликованные правки черновика пропадут. На сайте ничего не изменится.</> : CONFIRM_TEXT}
          </p>
          <div className="flex flex-wrap gap-3">
            <button type="button" autoFocus disabled={frozen} className={confirm.kind === "restore" ? dangerButton : primaryButton} onClick={confirmed}>
              {confirm.kind === "publish" ? "Опубликовать" : confirm.kind === "restore" ? "Вернуть" : "Заменить черновик"}
            </button>
            <button type="button" disabled={frozen} className={secondaryButton} onClick={() => setConfirm(null)}>
              Отмена
            </button>
          </div>
        </div>
      )}

      <section aria-labelledby="editions-heading" className="flex flex-col gap-3">
        <h2 id="editions-heading" className="text-xl font-semibold">
          История редакций
        </h2>
        {doc.editions.length === 0 ? (
          <p className="rounded-2xl bg-card p-5 text-sm opacity-70 shadow-sm">Документ ещё не публиковался.</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {doc.editions.map((edition) => (
              <li key={edition.id} className="flex flex-col gap-2 rounded-2xl bg-card p-4 shadow-sm md:flex-row md:items-center md:justify-between">
                <div className="min-w-0">
                  <p className="font-medium">
                    {edition.labelWithTime}
                    {edition.isCurrent && <span className="ml-2 text-sm font-medium text-green-800">Действует</span>}
                  </p>
                  <p className="text-xs opacity-60">
                    {edition.originLabel}
                    {edition.restoredFromLabel && ` из ${editionGenitive(edition.restoredFromLabel)}`}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <a href={documentPreviewHref(doc.id, edition.id)} target="_blank" rel="noopener noreferrer" className={secondaryButton}>
                    Открыть<span className="sr-only"> {edition.labelWithTime} (откроется в новой вкладке)</span>
                  </a>
                  <button type="button" disabled={frozen} className={secondaryButton} onClick={() => setConfirm({ kind: "to_draft", editionId: edition.id, label: edition.labelWithTime })}>
                    В черновик<span className="sr-only"> {edition.labelWithTime}</span>
                  </button>
                  {!edition.isCurrent && (
                    <button type="button" disabled={frozen} className={secondaryButton} onClick={() => setConfirm({ kind: "restore", editionId: edition.id, label: edition.labelWithTime })}>
                      Вернуть<span className="sr-only"> {edition.labelWithTime}</span>
                    </button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
