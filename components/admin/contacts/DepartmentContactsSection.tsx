"use client";

import { useEffect, useId, useRef, useState } from "react";
import { primaryButton, sendJson } from "@/components/admin/rooms/roomAdmin";
import {
  DepartmentContactDialog,
  departmentErrorText,
  type DepartmentContactsState,
  type DepartmentDialogState,
} from "@/components/admin/contacts/DepartmentContactDialog";
import { DragHandle, useDragReorder } from "@/components/admin/services/reorder";
import { CounterChip, EmptyNote, MoveButtons, NETWORK_ERROR, SectionHeader, smallButton } from "@/components/admin/services/ui";
import { DEPARTMENT_CONTACTS_MAX } from "@/lib/departmentContactLimits";
import { moveBy } from "@/lib/reorderList";
import type { DepartmentContact } from "@/types";

type Notice = { kind: "ok" | "error"; text: string };

/** Что изменилось в списке порядком: контакт, который переехал, — для сообщения скринридеру */
function movedId(before: number[], after: number[]): number {
  const first = before.findIndex((id, index) => id !== after[index]);
  if (first < 0) return after[0]!;
  let last = before.length - 1;
  while (before[last] === after[last]) last -= 1;
  return before[first] === after[last] ? before[first]! : after[first]!;
}

/**
 * Дополнительные контакты подразделений — до пяти. Список, создание и правка (компактное окно), удаление и
 * порядок (ручка, ↑/↓). Живёт ВНЕ формы основных контактов и сохраняется отдельно: каждое действие — свой запрос
 * на сервер, сверяющий версию списка. Ни одно действие не обновляет страницу целиком (`router.refresh` не
 * зовётся), поэтому несохранённые правки основной формы — адрес, телефон, точка — остаются как были.
 *
 * Итог каждого действия называется: «Контакт … добавлен», «Порядок сохранён», «Порядок не сохранён …». Отказ
 * порядка (устарело, ошибка, нет связи) возвращает список к сохранённому; отказ в окне оставляет введённое.
 */
export function DepartmentContactsSection({
  initial,
  phoneExample,
}: {
  initial: DepartmentContactsState;
  phoneExample: string;
}) {
  const headingId = useId();
  const [saved, setSaved] = useState<DepartmentContactsState>(initial);
  // Порядок, который пользователь только что выбрал: показывается, пока идёт запись, затем сохранённый
  const [pending, setPending] = useState<number[] | null>(null);
  const [dialog, setDialog] = useState<DepartmentDialogState | null>(null);
  const [confirmId, setConfirmId] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [announce, setAnnounce] = useState("");
  const latest = useRef(saved);
  const returnFocus = useRef<string | null>(null);
  useEffect(() => {
    latest.current = saved;
  });

  const byId = new Map(saved.contacts.map((contact) => [contact.id, contact]));
  const shown: DepartmentContact[] = pending ? pending.flatMap((id) => byId.get(id) ?? []) : saved.contacts;
  const ids = shown.map((contact) => contact.id);
  const atLimit = saved.contacts.length >= DEPARTMENT_CONTACTS_MAX;

  function openDialog(next: DepartmentDialogState, focusId: string) {
    returnFocus.current = focusId;
    setConfirmId(null);
    setNotice(null);
    setDialog(next);
  }

  function closeDialog() {
    setDialog(null);
    const target = returnFocus.current;
    // Окно уже размонтировано: возвращаем фокус на кнопку, с которой его открыли
    if (target) window.setTimeout(() => (document.getElementById(target) ?? document.getElementById("department-add"))?.focus(), 0);
  }

  async function persistOrder(next: number[]) {
    const before = latest.current.contacts.map((contact) => contact.id);
    setPending(next);
    setBusy(true);
    setNotice(null);
    try {
      const res = await sendJson("/api/admin/hotel-department-contacts/order", "PUT", { version: latest.current.version, ids: next });
      if (!res) return;
      const data = res.data as { contacts?: DepartmentContact[]; version?: string; error?: string };
      if (res.status === 200 && data.contacts && data.version) {
        setSaved({ contacts: data.contacts, version: data.version });
        const moved = byId.get(movedId(before, next));
        setNotice({ kind: "ok", text: "Порядок сохранён." });
        setAnnounce(`«${moved?.name ?? ""}» — ${next.indexOf(movedId(before, next)) + 1}-й из ${next.length}`);
        return;
      }
      if (data.contacts && data.version) setSaved({ contacts: data.contacts, version: data.version });
      setNotice({ kind: "error", text: `Порядок не сохранён. ${departmentErrorText(data.error, undefined, "list")} Показан сохранённый порядок.` });
    } catch {
      setNotice({ kind: "error", text: `Порядок не сохранён. ${NETWORK_ERROR} Показан сохранённый порядок.` });
    } finally {
      setPending(null);
      setBusy(false);
    }
  }

  async function remove(contact: DepartmentContact) {
    setBusy(true);
    setNotice(null);
    try {
      const res = await sendJson(`/api/admin/hotel-department-contacts/${contact.id}`, "DELETE", { version: latest.current.version });
      if (!res) return;
      const data = res.data as { contacts?: DepartmentContact[]; version?: string; error?: string; usedBy?: unknown };
      if (data.contacts && data.version) setSaved({ contacts: data.contacts, version: data.version });
      if (res.status === 200) {
        setNotice({ kind: "ok", text: `Контакт «${contact.name}» удалён.` });
      } else {
        setNotice({ kind: "error", text: `Контакт «${contact.name}» не удалён. ${departmentErrorText(data.error, data.usedBy, "list")}` });
      }
    } catch {
      setNotice({ kind: "error", text: `Контакт «${contact.name}» не удалён. ${NETWORK_ERROR}` });
    } finally {
      setConfirmId(null);
      setBusy(false);
    }
  }

  const drag = useDragReorder({
    listId: "department-contacts",
    ids: ids.map(String),
    disabled: busy || dialog !== null,
    onReorder: (next) => void persistOrder(next.map(Number)),
  });

  return (
    <section aria-labelledby={headingId} className="bg-card rounded-2xl shadow-sm p-5 md:p-6 flex flex-col gap-4">
      <SectionHeader
        id={headingId}
        title="Дополнительные контакты"
        counter={<CounterChip>{`${saved.contacts.length} из ${DEPARTMENT_CONTACTS_MAX}`}</CounterChip>}
      >
        Контакты отделов и служб — например, бронирования или ресторана. На странице «Контакты» они показываются под основными; пока
        контактов нет, этого раздела на странице нет. Каждое действие здесь сохраняется сразу, отдельно от формы выше, и её
        несохранённые правки не затрагивает.
      </SectionHeader>

      {shown.length === 0 ? (
        <EmptyNote>Дополнительных контактов пока нет.</EmptyNote>
      ) : (
        <ol className="flex flex-col gap-1.5">
          {shown.map((contact, index) => (
            <li
              key={contact.id}
              {...drag.rowProps(String(contact.id))}
              className={`flex flex-wrap items-center gap-x-2 gap-y-2 rounded-xl border border-black/10 bg-background px-2 py-2 text-sm sm:flex-nowrap ${drag.rowClass(String(contact.id))}`}
            >
              <DragHandle label={contact.name} props={drag.handleProps(String(contact.id))} />
              <span className="w-5 shrink-0 text-xs tabular-nums opacity-50">{index + 1}</span>
              <span className="min-w-0 flex-1 basis-40">
                <span className="block break-words font-medium">{contact.name}</span>
                <span className="mt-0.5 block break-words text-xs opacity-70">
                  {[contact.phone, contact.email, contact.hours].filter(Boolean).join(" · ")}
                </span>
              </span>
              {confirmId === contact.id ? (
                <span className="flex flex-wrap items-center gap-2" role="group" aria-label={`Удалить «${contact.name}»?`}>
                  <span className="text-xs">Удалить?</span>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void remove(contact)}
                    className="inline-flex min-h-8 items-center rounded-lg bg-red-700 px-3 text-sm font-medium text-white transition hover:brightness-110 disabled:opacity-60"
                  >
                    Да, удалить
                  </button>
                  <button type="button" disabled={busy} onClick={() => setConfirmId(null)} className={smallButton}>
                    Отмена
                  </button>
                </span>
              ) : (
                <span className="flex flex-wrap items-center gap-2">
                  <MoveButtons
                    title={contact.name}
                    index={index}
                    count={shown.length}
                    busy={busy || dialog !== null}
                    onMove={(delta) => {
                      const next = moveBy(ids.map(String), index, delta);
                      if (next) void persistOrder(next.map(Number));
                    }}
                  />
                  <button
                    id={`department-edit-${contact.id}`}
                    type="button"
                    disabled={busy}
                    onClick={() => openDialog({ mode: "edit", id: contact.id }, `department-edit-${contact.id}`)}
                    className={smallButton}
                  >
                    Изменить<span className="sr-only"> «{contact.name}»</span>
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      setNotice(null);
                      setConfirmId(contact.id);
                    }}
                    className={smallButton}
                  >
                    Удалить<span className="sr-only"> «{contact.name}»</span>
                  </button>
                </span>
              )}
            </li>
          ))}
        </ol>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <button
          id="department-add"
          type="button"
          disabled={busy || atLimit}
          aria-describedby={atLimit ? "department-limit" : undefined}
          onClick={() => openDialog({ mode: "create" }, "department-add")}
          className={primaryButton}
        >
          Добавить контакт
        </button>
        {atLimit && (
          <span id="department-limit" className="text-sm opacity-70">
            Достигнут предел — пять контактов. Чтобы добавить новый, удалите ненужный.
          </span>
        )}
      </div>

      <div aria-live="polite">
        {notice && <p className={notice.kind === "error" ? "text-sm text-red-700" : "text-sm opacity-70"}>{notice.text}</p>}
      </div>
      <p aria-live="polite" className="sr-only">
        {announce}
      </p>

      {dialog && (
        <DepartmentContactDialog
          // Новое окно на каждое открытие: прежнее состояние формы не переносится
          key={dialog.mode === "edit" ? `edit-${dialog.id}` : "create"}
          state={dialog}
          contacts={saved.contacts}
          version={saved.version}
          phoneExample={phoneExample}
          onClose={closeDialog}
          onSaved={(result, message) => {
            setSaved(result);
            setNotice({ kind: "ok", text: message });
            closeDialog();
          }}
          onSync={setSaved}
        />
      )}
    </section>
  );
}
