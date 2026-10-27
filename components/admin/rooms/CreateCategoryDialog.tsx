"use client";

import { useRouter } from "next/navigation";
import { useId, useRef, useState } from "react";
import { RoomDialog } from "@/components/admin/rooms/RoomDialog";
import { FieldProblem } from "@/components/ui/FieldProblem";
import { useFieldValidation } from "@/lib/useFieldValidation";
import { fieldClass, primaryButton, roomErrorText, secondaryButton, sendJson } from "@/components/admin/rooms/roomAdmin";
import { NETWORK_ERROR, UNSAVED_TEXT, useUnsavedGuard } from "@/components/admin/services/ui";

/**
 * «Добавить категорию»: окно с единственным полем — названием. Категория создаётся скрытым черновиком
 * (lib/db/rooms.ts, createRoomCategoryDraft): цена, вместимость и число номеров остаются пустыми и заполняются
 * в редакторе, фиктивные значения не подставляются; черновик нигде не виден, пока его не опубликуют. После
 * создания — сразу переход в редактор. Пока категория создаётся, повторная отправка и закрытие недоступны.
 */
export function CreateCategoryDialog() {
  const [open, setOpen] = useState(false);
  const triggerId = useId();

  function close() {
    setOpen(false);
    // Фокус возвращается на кнопку, когда окно уже ушло из top layer
    requestAnimationFrame(() => document.getElementById(triggerId)?.focus());
  }

  return (
    <>
      <button id={triggerId} type="button" onClick={() => setOpen(true)} className={primaryButton}>
        Добавить категорию
      </button>
      {open && <Dialog onClose={close} />}
    </>
  );
}

function Dialog({ onClose }: { onClose: () => void }) {
  const router = useRouter();
  const fieldId = useId();
  const errorId = useId();
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Отказ, относящийся к самому полю «Название»: красная рамка, текст — только скринридеру
  const [nameError, setNameError] = useState<string | null>(null);
  const validation = useFieldValidation();
  const emptyName = name.trim() ? undefined : "Укажите название.";
  // Повторная отправка отбрасывается ещё до перерисовки: два нажатия в один кадр
  const sending = useRef(false);

  useUnsavedGuard(name.trim() !== "" && !done);

  function requestClose() {
    if (busy || sending.current || done) return;
    if (name.trim() !== "" && !window.confirm(UNSAVED_TEXT)) return;
    onClose();
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (sending.current) return;
    if (!validation.submit({ name: emptyName }, ["name"], () => fieldId)) return;
    sending.current = true;
    setBusy(true);
    setError(null);
    setNameError(null);
    try {
      const res = await sendJson("/api/admin/rooms", "POST", { name: name.trim() });
      // null — сессия кончилась, браузер уходит на вход
      if (!res) return;
      const created = res.data.category as { id: string } | undefined;
      if (res.status === 201 && created) {
        setDone(true);
        router.push(`/admin/rooms/${created.id}`);
        // Окно остаётся занятым до перехода: повторного создания не будет
        return;
      }
      if (res.status === 400) setNameError("Проверьте название: от 1 до 80 символов.");
      else setError(roomErrorText(res.data));
    } catch {
      setError(NETWORK_ERROR);
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }

  return (
    <RoomDialog title="Новая категория" onRequestClose={requestClose} closeDisabled={busy || done} initialFocusId={fieldId}>
      <form onSubmit={submit} noValidate className="flex flex-col gap-3">
        <p className="text-sm opacity-70">
          Достаточно названия: категория сохранится скрытым черновиком. Цену, вместимость и число номеров вы укажете в редакторе — до публикации
          гостям она не видна.
        </p>
        <div className="flex flex-col gap-1.5">
          <label htmlFor={fieldId} className="text-sm font-medium">
            Название
          </label>
          <input
            id={fieldId}
            value={name}
            maxLength={80}
            placeholder="Например: Стандарт"
            readOnly={busy || done}
            onChange={(event) => {
              setName(event.target.value);
              setError(null);
              setNameError(null);
            }}
            onBlur={() => validation.touch("name")}
            aria-invalid={nameError ? true : validation.invalid("name", emptyName)}
            aria-describedby={`${fieldId}-problem`}
            className={fieldClass}
          />
          <FieldProblem id={`${fieldId}-problem`} text={nameError ?? (validation.checked("name") ? emptyName : undefined)} />
          {error && (
            <p id={errorId} role="alert" className="text-sm text-red-700">
              {error}
            </p>
          )}
          {done && (
            <p role="status" className="text-sm opacity-70">
              Черновик создан
            </p>
          )}
        </div>
        <div className="flex flex-wrap justify-end gap-2 pt-1">
          <button type="button" onClick={requestClose} disabled={busy || done} className={secondaryButton}>
            Отмена
          </button>
          <button type="submit" disabled={busy || done} className={primaryButton}>
            {busy || done ? "Создаём…" : "Создать черновик"}
          </button>
        </div>
      </form>
    </RoomDialog>
  );
}
