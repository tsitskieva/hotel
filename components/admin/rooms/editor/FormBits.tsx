"use client";

import type { ReactNode } from "react";
import { FieldProblem } from "@/components/ui/FieldProblem";
import { fieldClass } from "@/components/admin/rooms/roomAdmin";
import { useRoomEditor } from "@/components/admin/rooms/editor/context";
import { PUBLISH_REQUIRED_FIELDS, ROOM_FIELD_LABELS } from "@/lib/roomCategoryFields";
import type { TextKey } from "@/lib/roomEditorDraft";

export function FieldGroup({ title, hint, children }: { title: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-4 rounded-2xl bg-card p-4 shadow-sm md:p-5">
      <div>
        <h2 className="text-lg font-semibold">{title}</h2>
        {hint && <p className="mt-0.5 max-w-3xl text-sm opacity-70">{hint}</p>}
      </div>
      {children}
    </section>
  );
}

/** Поле формы. `plain` — значение только для чтения: подпись без связи с полем ввода */
export function Field({
  id,
  label,
  required,
  plain,
  hint,
  problem,
  children,
}: {
  id: string;
  label: string;
  required?: boolean;
  plain?: boolean;
  hint?: ReactNode;
  problem?: string;
  children: ReactNode;
}) {
  const caption = (
    <>
      {label}
      {required && <span className="ml-2 text-xs font-normal opacity-60">нужно для публикации</span>}
    </>
  );
  return (
    <div id={plain ? id : undefined} className="flex min-w-0 scroll-mt-6 flex-col gap-1.5">
      {plain ? (
        <p className="text-sm font-medium">{caption}</p>
      ) : (
        <label htmlFor={id} className="text-sm font-medium">
          {caption}
        </label>
      )}
      {children}
      {/* Есть всегда: на него ссылается aria-describedby поля. Ошибка поля на экране не пишется — красная рамка у поля,
          для скринридера она добавляется к описанию */}
      <p id={`${id}-hint`} className={hint ? "text-xs opacity-60" : "sr-only"}>
        {hint}
        <FieldProblem id={`${id}-problem`} text={problem} />
      </p>
    </div>
  );
}

/**
 * Текстовое поле категории из общего черновика. Нативной проверки `required` нет (форма `noValidate`, атрибута
 * нет): поля скрытых вкладок не блокируют отправку, обязательность показывает «нужно для публикации» и блокеры.
 */
export function TextField({
  k,
  max,
  multiline,
  inputMode,
  label,
  hint,
}: {
  k: TextKey;
  max: number;
  multiline?: number;
  inputMode?: "numeric" | "decimal";
  label?: string;
  hint?: ReactNode;
}) {
  const { draft, evaluation, setValue, state } = useRoomEditor();
  const id = `field-${k}`;
  const problem = evaluation.problems[k];
  const common = {
    id,
    value: draft.values[k],
    maxLength: max,
    onChange: (event: { target: { value: string } }) => setValue(k, event.target.value),
    "aria-invalid": problem ? true : undefined,
    "aria-describedby": `${id}-hint`,
    className: fieldClass,
  };
  return (
    <Field id={id} label={label ?? ROOM_FIELD_LABELS[k]} required={state === "draft" && (PUBLISH_REQUIRED_FIELDS as readonly string[]).includes(k)} hint={hint} problem={problem}>
      {multiline ? <textarea rows={multiline} {...common} /> : <input inputMode={inputMode} {...common} />}
    </Field>
  );
}
