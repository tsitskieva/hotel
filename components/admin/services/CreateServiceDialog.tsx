"use client";

import { FieldProblem } from "@/components/ui/FieldProblem";
import { useFieldValidation } from "@/lib/useFieldValidation";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";
import { fieldClass, primaryButton, secondaryButton, sendJson } from "@/components/admin/rooms/roomAdmin";
import { NETWORK_ERROR, UNSAVED_TEXT, useUnsavedGuard } from "@/components/admin/services/ui";
import { SERVICE_LIMITS } from "@/lib/serviceFields";

/**
 * «Новая услуга»: компактное окно по центру поверх списка — каталог не сдвигается. Единственное поле —
 * название; цену, способ расчёта, показ на сайте и участие в заявке владелец задаёт позже в редакторе.
 * Услуга создаётся скрытой и не участвующей в заявке, с прежним состоянием «стоимость не выбрана»
 * (lib/db/services.ts, createServiceUnique) — бесплатность и цена молча не назначаются.
 *
 * Нативный `<dialog>` в модальном режиме, как окно подробностей услуги (ServicePopup): фон inert, фокус
 * внутри окна, прокрутка страницы заблокирована, пока окно открыто; закрывают «×», Escape, «Отмена»
 * и нажатие на затемнение, фокус возвращается на кнопку, которая окно открыла. Закрытие заполненного
 * окна — с тем же предупреждением о несохранённом тексте, что и в других редакторах «Услуг». Пока
 * услуга создаётся, повторная отправка и любое закрытие недоступны. Ошибка ввод не стирает.
 */
export function CreateServiceDialog({ triggerLabel = "+ Добавить услугу" }: { triggerLabel?: string }) {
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
        {triggerLabel}
      </button>
      {open && <Dialog onClose={close} />}
    </>
  );
}

function Dialog({ onClose }: { onClose: () => void }) {
  const router = useRouter();
  const ref = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const titleId = useId();
  const fieldId = useId();
  const errorId = useId();
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<{ text: string; existingId?: string } | null>(null);
  // Отказ, относящийся к полю «Название» (пусто, повтор, неверная длина): красная рамка, текст — только скринридеру;
  // ссылка «Открыть существующую» при повторе остаётся действием рядом с полем
  const [nameError, setNameError] = useState<{ text: string; existingId?: string } | null>(null);
  const validation = useFieldValidation();
  const emptyName = name.trim() ? undefined : "Укажите название.";
  // Повторная отправка отбрасывается ещё до перерисовки: два нажатия в один кадр
  const sending = useRef(false);

  // Повтор названия — не потеря ввода: «Открыть существующую» не должна спрашивать про несохранённое
  useUnsavedGuard(name.trim() !== "" && !error?.existingId && !done);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    // Повторный запуск эффекта (StrictMode) застаёт окно открытым — открывать второй раз нельзя
    if (!dialog.open) dialog.showModal();
    // Начальный фокус — поле названия (showModal ставит его на первую кнопку, «×»)
    input.current?.focus();
    const root = document.documentElement;
    const previous = root.style.overflow;
    root.style.overflow = "hidden";
    return () => {
      root.style.overflow = previous;
    };
  }, []);

  /** Закрыть можно, пока услуга не создаётся; заполненное окно — после подтверждения */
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
      const res = await sendJson("/api/admin/services", "POST", { name: name.trim() });
      // null — сессия кончилась, браузер уходит на вход
      if (!res) return;
      const service = res.data.service as { id: string } | undefined;
      if (res.status === 201 && service) {
        setDone(true);
        router.push(`/admin/services/${service.id}`);
        // Окно остаётся занятым до перехода: повторного создания не будет
        return;
      }
      if (res.status === 409 && res.data.error === "name_taken" && typeof res.data.id === "string") {
        setNameError({ text: "Услуга с таким названием уже существует.", existingId: res.data.id });
      } else if (res.status === 400) {
        setNameError({ text: "Проверьте название: от 1 до 120 символов." });
      } else {
        setError({ text: "Не удалось создать услугу. Ничего не создано — попробуйте ещё раз." });
      }
    } catch {
      setError({ text: NETWORK_ERROR });
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      // Escape: не закрываем сами — решает requestClose (занято / несохранённый текст)
      onCancel={(event) => {
        event.preventDefault();
        requestClose();
      }}
      // Нажатие на затемнение: у диалога нет внутренних отступов, поэтому цель — сам диалог
      onClick={(event) => event.target === ref.current && requestClose()}
      className="m-auto w-[min(28rem,calc(100vw-2rem))] overflow-hidden rounded-2xl bg-background p-0 text-foreground shadow-2xl backdrop:bg-black/50"
    >
      <form onSubmit={submit} noValidate className="flex flex-col gap-3 p-5">
        <div className="flex items-start justify-between gap-3">
          <h2 id={titleId} className="text-lg font-semibold">
            Новая услуга
          </h2>
          <button
            type="button"
            onClick={requestClose}
            disabled={busy || done}
            aria-label="Закрыть"
            className="-mr-2 -mt-1 inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-2xl leading-none transition hover:bg-accent-soft disabled:opacity-40"
          >
            <span aria-hidden>×</span>
          </button>
        </div>
        <p className="text-sm opacity-70">Создайте услугу. После этого вы сможете настроить ее отображение на сайте и в форме заявки</p>
        <div className="flex flex-col gap-1.5">
          <label htmlFor={fieldId} className="text-sm font-medium">
            Название
          </label>
          <input
            id={fieldId}
            ref={input}
            value={name}
            maxLength={SERVICE_LIMITS.name}
            placeholder="Например: Поздний выезд"
            readOnly={busy || done}
            onChange={(event) => {
              setName(event.target.value);
              setError(null);
              setNameError(null);
            }}
            onBlur={() => validation.touch("name")}
            aria-invalid={nameError ? true : validation.invalid("name", emptyName)}
            aria-describedby={`${errorId} ${fieldId}-problem`}
            className={fieldClass}
          />
          <FieldProblem id={`${fieldId}-problem`} text={nameError?.text ?? (validation.checked("name") ? emptyName : undefined)} />
          {nameError?.existingId && (
            <Link href={`/admin/services/${nameError.existingId}`} className="text-sm underline underline-offset-2 hover:no-underline">
              Открыть существующую услугу
            </Link>
          )}
          {error && (
            <p id={errorId} role="alert" className="text-sm text-red-700">
              {error.text}
            </p>
          )}
          {done && (
            <p role="status" className="text-sm opacity-70">
              Услуга создана
            </p>
          )}
        </div>
        <div className="flex flex-wrap justify-end gap-2 pt-1">
          <button type="button" onClick={requestClose} disabled={busy || done} className={secondaryButton}>
            Отмена
          </button>
          <button type="submit" disabled={busy || done} className={primaryButton}>
            {busy || done ? "Создаём…" : "Создать услугу"}
          </button>
        </div>
      </form>
    </dialog>
  );
}
