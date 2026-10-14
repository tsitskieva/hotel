"use client";

import { useEffect, useId, useRef, type ReactNode } from "react";

/**
 * Оболочка модальных окон раздела «Номера» (создание категории, порядок и рекомендации): нативный `<dialog>` в
 * модальном режиме, как окно «Новая услуга» — фон inert, фокус внутри окна, прокрутка страницы заблокирована, пока
 * окно открыто. Закрытие (×, Escape, затемнение) не делается само: его решает `onRequestClose` родителя (занято /
 * несохранённый ввод). Окно монтируют, только пока оно открыто.
 */
export function RoomDialog({
  title,
  onRequestClose,
  closeDisabled = false,
  initialFocusId,
  width = "28rem",
  children,
}: {
  title: string;
  onRequestClose: () => void;
  closeDisabled?: boolean;
  /** Что получает фокус при открытии (по умолчанию showModal ставит его на «×») */
  initialFocusId?: string;
  width?: string;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    // Повторный запуск эффекта (StrictMode) застаёт окно открытым — открывать второй раз нельзя
    if (!dialog.open) dialog.showModal();
    if (initialFocusId) document.getElementById(initialFocusId)?.focus();
    const root = document.documentElement;
    const previous = root.style.overflow;
    root.style.overflow = "hidden";
    return () => {
      root.style.overflow = previous;
    };
  }, [initialFocusId]);

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault();
        onRequestClose();
      }}
      // Нажатие на затемнение: у диалога нет внутренних отступов, поэтому цель — сам диалог
      onClick={(event) => event.target === ref.current && onRequestClose()}
      style={{ width: `min(${width}, calc(100vw - 2rem))` }}
      className="m-auto overflow-hidden rounded-2xl bg-background p-0 text-foreground shadow-2xl backdrop:bg-black/50"
    >
      <div className="flex max-h-[calc(100vh-4rem)] flex-col gap-3 p-5">
        <div className="flex items-start justify-between gap-3">
          <h2 id={titleId} className="text-lg font-semibold">
            {title}
          </h2>
          <button
            type="button"
            onClick={onRequestClose}
            disabled={closeDisabled}
            aria-label="Закрыть"
            className="-mr-2 -mt-1 inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-2xl leading-none transition hover:bg-accent-soft disabled:opacity-40"
          >
            <span aria-hidden>×</span>
          </button>
        </div>
        <div className="flex min-h-0 flex-col gap-3 overflow-y-auto">{children}</div>
      </div>
    </dialog>
  );
}
