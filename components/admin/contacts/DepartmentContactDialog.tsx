"use client";

import { useEffect, useId, useRef, useState } from "react";
import { fieldClass, primaryButton, secondaryButton, sendJson } from "@/components/admin/rooms/roomAdmin";
import { NETWORK_ERROR, useUnsavedGuard } from "@/components/admin/services/ui";
import { DEPARTMENT_CONTACT_LIMITS } from "@/lib/departmentContactLimits";
import type { DepartmentContact } from "@/types";

type FieldKey = "name" | "phone" | "email" | "hours";
type Values = Record<FieldKey, string>;
/** Ключи ошибок сервера (DepartmentContactField) */
type ServerFields = Partial<Record<FieldKey | "channel", string>>;

export interface DepartmentContactsState {
  contacts: DepartmentContact[];
  version: string;
}

export type DepartmentDialogState = { mode: "create" } | { mode: "edit"; id: number };

const FIELDS: FieldKey[] = ["name", "phone", "email", "hours"];

const toValues = (contact: DepartmentContact | null): Values => ({
  name: contact?.name ?? "",
  phone: contact?.phone ?? "",
  email: contact?.email ?? "",
  hours: contact?.hours ?? "",
});

/**
 * Отказы ручек словами владельца. «Не сохранено» — всегда явно: что произошло и что делать. `context` — где
 * отказ: в окне контакта (введённое сохранено в окне) или в списке (порядок, удаление: окна нет).
 */
export function departmentErrorText(error: unknown, usedBy?: unknown, context: "dialog" | "list" = "dialog"): string {
  switch (error) {
    case "stale":
      return context === "dialog"
        ? "Список контактов уже изменили — в другой вкладке или другой администратор. Список обновлён; то, что вы ввели, сохранено в окне. Проверьте и нажмите «Сохранить» ещё раз."
        : "Список контактов уже изменили — в другой вкладке или другой администратор. Список обновлён. Проверьте его и повторите действие, если оно ещё нужно.";
    case "limit_reached":
      return "Уже пять дополнительных контактов — это предел. Удалите ненужный и добавьте новый. Список обновлён.";
    case "not_found":
      return "Этот контакт уже удалён — в другой вкладке или другим администратором. Список обновлён.";
    case "in_use":
      return `Нельзя удалить: контакт используется${Array.isArray(usedBy) && usedBy.length > 0 ? ` (${usedBy.join(", ")})` : ""}.`;
    case "invalid_fields":
      return "Проверьте отмеченные поля.";
    default:
      return context === "dialog" ? "Не удалось сохранить. Ничего не изменилось — попробуйте ещё раз." : "Попробуйте ещё раз.";
  }
}

/**
 * Одно окно на создание и правку контакта подразделения: название, телефон, почта, часы работы. Нативный
 * `<dialog>` в модальном режиме, как «Новое удобство»: фон inert, фокус внутри, Escape / «×» / «Отмена» /
 * затемнение закрывают, при несохранённой правке — вопрос перед отбрасыванием. Запись делает окно, итог — у
 * родителя (`onSaved`).
 *
 * Сохранение независимо от основной формы контактов: окно с ней не связано и её черновик не трогает.
 *
 * Отказ ввод не стирает. При «устарело» родитель получает свежий список (`onSync`), а окно остаётся открытым
 * и «переставляет основу»: поля, которые пользователь не менял, берут свежие значения, изменённые им — остаются
 * как введены; на сервер уходит только то, что пользователь изменил, поэтому повторное «Сохранить» не затирает
 * чужую правку других полей.
 */
export function DepartmentContactDialog({
  state,
  contacts,
  version,
  phoneExample,
  onClose,
  onSaved,
  onSync,
}: {
  state: DepartmentDialogState;
  /** Актуальный список родителя — по нему окно узнаёт, что контакт изменили или удалили */
  contacts: DepartmentContact[];
  /** Версия списка, с которой работает экран; после «устарело» родитель обновляет её */
  version: string;
  phoneExample: string;
  onClose: () => void;
  onSaved: (result: DepartmentContactsState, message: string) => void;
  onSync: (result: DepartmentContactsState) => void;
}) {
  const editId = state.mode === "edit" ? state.id : null;
  const base = editId === null ? null : (contacts.find((contact) => contact.id === editId) ?? null);
  const missing = editId !== null && base === null;
  const baseValues = toValues(base);
  const baseKey = JSON.stringify(baseValues);

  const ref = useRef<HTMLDialogElement>(null);
  const nameInput = useRef<HTMLInputElement>(null);
  const titleId = useId();
  const idPrefix = useId();
  const channelHintId = useId();
  const errorId = useId();
  const [values, setValues] = useState<Values>(baseValues);
  const [prevBase, setPrevBase] = useState<Values>(baseValues);
  const [fieldErrors, setFieldErrors] = useState<ServerFields>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const sending = useRef(false);

  // Основа изменилась (после «устарело»): поля, которых пользователь не касался, берут новые значения
  if (!missing && JSON.stringify(prevBase) !== baseKey) {
    setPrevBase(baseValues);
    setValues((current) => {
      const next = { ...current };
      for (const key of FIELDS) if (current[key] === prevBase[key]) next[key] = baseValues[key];
      return next;
    });
  }

  const changed = FIELDS.filter((key) => values[key].trim() !== baseValues[key].trim());
  const dirty = state.mode === "create" ? FIELDS.some((key) => values[key].trim() !== "") : changed.length > 0;
  useUnsavedGuard(dirty && !busy);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    // Повторный запуск эффекта (StrictMode) застаёт окно открытым — открывать второй раз нельзя
    if (!dialog.open) dialog.showModal();
    // showModal ставит фокус на первую кнопку («×»): переводим на название
    nameInput.current?.focus();
    const root = document.documentElement;
    const previous = root.style.overflow;
    root.style.overflow = "hidden";
    return () => {
      root.style.overflow = previous;
    };
    // Окно открывается один раз на своё состояние
  }, []);

  function requestClose() {
    if (busy || sending.current) return;
    if (dirty && !window.confirm("Есть несохранённые изменения. Закрыть окно без сохранения?")) return;
    onClose();
  }

  function set(key: FieldKey, value: string) {
    setValues((current) => ({ ...current, [key]: value }));
    setFieldErrors((current) => {
      if (!(key in current) && !("channel" in current)) return current;
      const next = { ...current };
      delete next[key];
      if (key === "phone" || key === "email") delete next.channel;
      return next;
    });
    setError(null);
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (sending.current || missing) return;

    const local: ServerFields = {};
    if (!values.name.trim()) local.name = "Укажите название подразделения";
    const patchBlocksChannel =
      state.mode === "edit"
        ? !(changed.includes("phone") ? values.phone.trim() : baseValues.phone) && !(changed.includes("email") ? values.email.trim() : baseValues.email)
        : !values.phone.trim() && !values.email.trim();
    if (patchBlocksChannel) local.channel = "Укажите телефон или почту — хотя бы один способ связи";
    if (Object.keys(local).length > 0) {
      setFieldErrors(local);
      setError(null);
      (local.name ? nameInput.current : document.getElementById(`${idPrefix}-phone`))?.focus();
      return;
    }
    if (state.mode === "edit" && changed.length === 0) {
      onClose();
      return;
    }

    sending.current = true;
    setBusy(true);
    setError(null);
    setFieldErrors({});
    try {
      const body =
        state.mode === "create"
          ? { version, name: values.name, phone: values.phone, email: values.email, hours: values.hours }
          : { version, ...Object.fromEntries(changed.map((key) => [key, values[key]])) };
      const res =
        state.mode === "create"
          ? await sendJson("/api/admin/hotel-department-contacts", "POST", body)
          : await sendJson(`/api/admin/hotel-department-contacts/${state.id}`, "PATCH", body);
      // null — сессия кончилась, браузер уходит на вход
      if (!res) return;
      const data = res.data as { contacts?: DepartmentContact[]; version?: string; id?: number | null; error?: string; fields?: ServerFields; usedBy?: unknown };
      if ((res.status === 200 || res.status === 201) && data.contacts && data.version) {
        const saved = data.contacts.find((contact) => contact.id === (state.mode === "edit" ? state.id : data.id));
        const name = saved?.name ?? values.name.trim();
        onSaved(
          { contacts: data.contacts, version: data.version },
          state.mode === "create" ? `Контакт «${name}» добавлен.` : `Изменения контакта «${name}» сохранены.`
        );
        return;
      }
      if (data.contacts && data.version) onSync({ contacts: data.contacts, version: data.version });
      if (data.fields) setFieldErrors(data.fields);
      setError(departmentErrorText(data.error, data.usedBy));
    } catch {
      setError(NETWORK_ERROR);
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }

  const fieldId = (key: FieldKey) => `${idPrefix}-${key}`;
  const problem = (key: FieldKey) => fieldErrors[key] ?? (key === "phone" || key === "email" ? fieldErrors.channel : undefined);

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      // Escape: не закрываем сами — решает requestClose (занято / несохранённая правка)
      onCancel={(event) => {
        event.preventDefault();
        requestClose();
      }}
      // Нажатие на затемнение: у диалога нет внутренних отступов, поэтому цель — сам диалог
      onClick={(event) => event.target === ref.current && requestClose()}
      className="m-auto max-h-[calc(100dvh-2rem)] w-[min(28rem,calc(100vw-2rem))] overflow-y-auto rounded-2xl bg-background p-0 text-foreground shadow-2xl backdrop:bg-black/50"
    >
      <form onSubmit={submit} noValidate className="flex flex-col gap-3 p-5">
        <div className="flex items-start justify-between gap-3">
          <h2 id={titleId} className="text-lg font-semibold">
            {state.mode === "edit" ? "Редактирование контакта" : "Новый контакт подразделения"}
          </h2>
          <button
            type="button"
            onClick={requestClose}
            disabled={busy}
            aria-label="Закрыть"
            className="-mr-2 -mt-1 inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-2xl leading-none transition hover:bg-accent-soft disabled:opacity-40"
          >
            <span aria-hidden>×</span>
          </button>
        </div>

        <div className="flex flex-col gap-1.5">
          <label htmlFor={fieldId("name")} className="text-sm font-medium">
            Название
          </label>
          <input
            id={fieldId("name")}
            ref={nameInput}
            value={values.name}
            maxLength={DEPARTMENT_CONTACT_LIMITS.name}
            readOnly={busy}
            placeholder="Например, Отдел бронирования"
            autoComplete="off"
            onChange={(event) => set("name", event.target.value)}
            aria-invalid={problem("name") ? true : undefined}
            aria-describedby={problem("name") ? `${fieldId("name")}-error` : undefined}
            className={fieldClass}
          />
          {problem("name") && (
            <p id={`${fieldId("name")}-error`} className="text-xs text-red-600">
              {problem("name")}
            </p>
          )}
        </div>

        <p id={channelHintId} className="text-xs opacity-70">
          Нужен телефон или почта — хотя бы один способ связи.
        </p>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="flex min-w-0 flex-col gap-1.5">
            <label htmlFor={fieldId("phone")} className="text-sm font-medium">
              Телефон
            </label>
            <input
              id={fieldId("phone")}
              value={values.phone}
              maxLength={40}
              readOnly={busy}
              inputMode="tel"
              placeholder={phoneExample}
              autoComplete="off"
              onChange={(event) => set("phone", event.target.value)}
              aria-invalid={problem("phone") ? true : undefined}
              aria-describedby={`${channelHintId}${problem("phone") ? ` ${fieldId("phone")}-error` : ""}`}
              className={fieldClass}
            />
            {problem("phone") && (
              <p id={`${fieldId("phone")}-error`} className="text-xs text-red-600">
                {problem("phone")}
              </p>
            )}
          </div>
          <div className="flex min-w-0 flex-col gap-1.5">
            <label htmlFor={fieldId("email")} className="text-sm font-medium">
              Почта
            </label>
            <input
              id={fieldId("email")}
              value={values.email}
              maxLength={DEPARTMENT_CONTACT_LIMITS.input}
              readOnly={busy}
              inputMode="email"
              placeholder="booking@hotel.ru"
              autoComplete="off"
              spellCheck={false}
              onChange={(event) => set("email", event.target.value)}
              aria-invalid={problem("email") ? true : undefined}
              aria-describedby={`${channelHintId}${problem("email") ? ` ${fieldId("email")}-error` : ""}`}
              className={fieldClass}
            />
            {problem("email") && (
              <p id={`${fieldId("email")}-error`} className="text-xs text-red-600">
                {problem("email")}
              </p>
            )}
          </div>
        </div>

        <div className="flex flex-col gap-1.5">
          <label htmlFor={fieldId("hours")} className="text-sm font-medium">
            Часы работы <span className="font-normal opacity-60">— необязательно</span>
          </label>
          <input
            id={fieldId("hours")}
            value={values.hours}
            maxLength={DEPARTMENT_CONTACT_LIMITS.hours}
            readOnly={busy}
            placeholder="Например, ежедневно 09:00–21:00"
            autoComplete="off"
            onChange={(event) => set("hours", event.target.value)}
            aria-invalid={problem("hours") ? true : undefined}
            aria-describedby={`${fieldId("hours")}-hint`}
            className={fieldClass}
          />
          <p id={`${fieldId("hours")}-hint`} className={problem("hours") ? "text-xs text-red-600" : "text-xs opacity-60"}>
            {problem("hours") ?? "Короткий текст до 80 символов, показывается рядом с контактом. Расписание он не заменяет."}
          </p>
        </div>

        {missing && (
          <p role="alert" className="text-sm text-red-700">
            Этот контакт уже удалён — в другой вкладке или другим администратором. Закройте окно: ничего не сохранено.
          </p>
        )}
        {error && (
          <p id={errorId} role="alert" className="text-sm text-red-700">
            {error}
          </p>
        )}

        <div className="flex flex-wrap justify-end gap-2 pt-1">
          <button type="button" onClick={requestClose} disabled={busy} className={secondaryButton}>
            Отмена
          </button>
          <button type="submit" disabled={busy || missing} className={primaryButton}>
            {busy ? "Сохраняем…" : state.mode === "edit" ? "Сохранить" : "Добавить"}
          </button>
        </div>
      </form>
    </dialog>
  );
}
