"use client";

import { useFieldValidation } from "@/lib/useFieldValidation";
import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { MediaListField, type MediaListTexts } from "@/components/admin/media/MediaListField";
import { fieldClass, primaryButton, secondaryButton } from "@/components/admin/rooms/roomAdmin";
import { Field } from "@/components/admin/services/serviceAdmin";
import { EXPANDED_LIMITS } from "@/lib/serviceExpanded";
import type { FeatureForm } from "@/lib/serviceEditorDraft";
import type { PhotoForm } from "@/lib/serviceMedia";

const PHOTO_TEXTS: MediaListTexts = {
  limit: () => "здесь одно фото — замените его или уберите.",
  altScope: "Описание относится только к этой возможности.",
  removeLabel: () => "Убрать фото возможности",
  primaryNote: "",
};

/**
 * Редактирование одной возможности в окне. Окно правит свою копию пункта: «Готово» применяет её к общему
 * черновику (это не публикация — неполный пункт допустим, недостающее видно в строке), «Отмена», Escape и
 * «×» отбрасывают. Фото грузится общим контролом C7; закрытие окна прерывает идущую загрузку (контрол
 * при размонтировании отменяет запросы), поздний результат закрытому окну не применяется. Файл,
 * уже принятый сервером, остаётся неприкреплённым ассетом — его судьбу решает уборка C7, окно ничего не
 * удаляет. «Готово» недоступно, пока фото грузится.
 *
 * Нативный `<dialog>` в модальном режиме, как окна «Новая услуга» и подробностей. Вынесен в body:
 * иначе Enter в его полях отправил бы форму редактора, в которой он открыт.
 */
export function FeatureDialog({
  initial,
  isNew,
  shown,
  onApply,
  onClose,
}: {
  initial: FeatureForm;
  isNew: boolean;
  /** После сохранения услуга будет показана на сайте: недостающее подсвечивается красным */
  shown: boolean;
  onApply: (feature: FeatureForm) => void;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleInput = useRef<HTMLInputElement>(null);
  const headingId = useId();
  const [draft, setDraft] = useState(initial);
  const [uploading, setUploading] = useState(false);
  // Окно закрыто: ни Готово, ни запоздалый результат загрузки уже ничего не применяют
  const closed = useRef(false);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    // StrictMode запускает эффект дважды: после первой очистки окно снова живое
    closed.current = false;
    // Повторный запуск эффекта (StrictMode) застаёт окно открытым — открывать второй раз нельзя
    if (!dialog.open) dialog.showModal();
    titleInput.current?.focus();
    const root = document.documentElement;
    const previous = root.style.overflow;
    root.style.overflow = "hidden";
    return () => {
      closed.current = true;
      root.style.overflow = previous;
    };
  }, []);

  const set = (patch: Partial<FeatureForm>) => setDraft((current) => ({ ...current, ...patch }));
  const setPhoto = (apply: (items: PhotoForm[]) => PhotoForm[]) => {
    if (closed.current) return;
    setDraft((current) => {
      const [photo] = apply(current.photo ? [current.photo] : []);
      return { ...current, photo: photo ?? null };
    });
  };

  function done() {
    if (uploading || closed.current) return;
    closed.current = true;
    onApply(draft);
  }

  function cancel() {
    closed.current = true;
    onClose();
  }

  const label = draft.title.trim() || "Возможность";
  // Название и описание обязательны, пока услуга показывается на сайте: поле красное после ухода из него
  const validation = useFieldValidation();
  const problems = {
    title: shown && !draft.title.trim() ? "Укажите название" : undefined,
    description: shown && !draft.description.trim() ? "Укажите описание" : undefined,
  };
  const dialog = (
    <dialog
      ref={ref}
      aria-labelledby={headingId}
      // Escape не закрывает мимо логики: отмена всегда отбрасывает копию окна
      onCancel={(event) => {
        event.preventDefault();
        cancel();
      }}
      className="m-auto max-h-[calc(100dvh-2rem)] w-[min(40rem,calc(100vw-2rem))] overflow-y-auto rounded-2xl bg-background p-0 text-foreground shadow-2xl backdrop:bg-black/50"
    >
      <div className="flex flex-col gap-4 p-5">
        <div className="flex items-start justify-between gap-3">
          <h2 id={headingId} className="text-lg font-semibold">
            {isNew ? "Новая возможность" : "Возможность"}
          </h2>
          <button
            type="button"
            onClick={cancel}
            aria-label="Закрыть без изменений"
            className="-mr-2 -mt-1 inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-2xl leading-none transition hover:bg-accent-soft"
          >
            <span aria-hidden>×</span>
          </button>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field id="feature-dialog-title" label="Название" required={shown} problem={validation.checked("title") ? problems.title : undefined}>
            <input
              id="feature-dialog-title"
              ref={titleInput}
              value={draft.title}
              maxLength={EXPANDED_LIMITS.featureTitle}
              onChange={(e) => set({ title: e.target.value })}
              onBlur={() => validation.touch("title")}
              aria-invalid={validation.invalid("title", problems.title)}
              aria-describedby="feature-dialog-title-hint"
              className={fieldClass}
            />
          </Field>
          <Field id="feature-dialog-fact" label="Короткий факт" hint="Необязательно: «до 20 гостей», «60 минут».">
            <input
              id="feature-dialog-fact"
              value={draft.fact}
              maxLength={EXPANDED_LIMITS.featureFact}
              onChange={(e) => set({ fact: e.target.value })}
              className={fieldClass}
            />
          </Field>
        </div>
        <Field id="feature-dialog-description" label="Описание" required={shown} problem={validation.checked("description") ? problems.description : undefined}>
          <textarea
            id="feature-dialog-description"
            rows={3}
            value={draft.description}
            maxLength={EXPANDED_LIMITS.featureDescription}
            onChange={(e) => set({ description: e.target.value })}
            onBlur={() => validation.touch("description")}
            aria-invalid={validation.invalid("description", problems.description)}
            aria-describedby="feature-dialog-description-hint"
            className={fieldClass}
          />
        </Field>
        <MediaListField
          id="feature-dialog-photo"
          label={shown ? "Фото (обязательно для показа)" : "Фото"}
          hint="Без фото пункт нельзя показывать на сайте."
          items={draft.photo ? [draft.photo] : []}
          onChange={setPhoto}
          fallbackAlt={label}
          max={1}
          altMax={EXPANDED_LIMITS.alt}
          onBusyChange={setUploading}
          texts={PHOTO_TEXTS}
          ordered={false}
        />
        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-black/10 pt-3">
          {uploading && <span className="mr-auto text-xs opacity-70">Идёт загрузка фото — дождитесь её или отмените.</span>}
          <button type="button" onClick={cancel} className={secondaryButton}>
            Отмена
          </button>
          <button type="button" onClick={done} disabled={uploading} className={primaryButton}>
            Готово
          </button>
        </div>
      </div>
    </dialog>
  );
  return createPortal(dialog, document.body);
}
