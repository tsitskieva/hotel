"use client";

import type { ReactNode } from "react";
import { FieldProblem } from "@/components/ui/FieldProblem";
import { fieldClass } from "@/components/admin/rooms/roomAdmin";
import { Chip } from "@/components/admin/services/ui";
import type { SectionState } from "@/lib/serviceEditorDraft";
import { SERVICE_PUBLIC_LIMITS } from "@/lib/serviceFields";

/** Нативный select редактора: поле как у остальных + стрелка с отступом справа (globals.css, .admin-select) */
export const selectClass = `${fieldClass} admin-select`;

/** Панель вкладки: компактнее прежней «Group» (без обязательного вступления) */
export function Panel({ title, children, intro }: { title?: string; intro?: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-4 rounded-2xl bg-card p-4 shadow-sm md:p-5">
      {(title || intro) && (
        <div>
          {title && <h2 className="text-base font-semibold">{title}</h2>}
          {intro && <p className="mt-0.5 text-xs opacity-60 max-w-3xl">{intro}</p>}
        </div>
      )}
      {children}
    </section>
  );
}

export function Toggle({
  id,
  checked,
  disabled,
  onChange,
  label,
  hint,
  problem,
}: {
  id: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
  label: string;
  hint?: string;
  problem?: string;
}) {
  return (
    <div className="flex flex-col gap-1">
      <label className="inline-flex min-h-9 w-fit items-center gap-2.5 text-sm font-medium">
        <input
          id={id}
          type="checkbox"
          checked={checked}
          disabled={disabled}
          onChange={(e) => onChange(e.target.checked)}
          aria-describedby={`${id}-hint`}
          aria-invalid={problem ? true : undefined}
          className="h-[18px] w-[18px] accent-[var(--accent)]"
        />
        {label}
      </label>
      {/* Ошибка — красная отметка переключателя и текст для скринридера; пояснение остаётся на экране */}
      <p id={`${id}-hint`} className={hint ? "text-xs opacity-60" : "sr-only"}>
        {hint}
        <FieldProblem id={`${id}-problem`} text={problem} />
      </p>
    </div>
  );
}

/** Выбор одного из нескольких вариантов карточками с коротким описанием (radiogroup) */
export function OptionCards<T extends string>({
  id,
  legend,
  name,
  value,
  options,
  onChange,
  disabled,
  problem,
}: {
  id: string;
  legend: string;
  name: string;
  value: T | "";
  options: { value: T; title: string; text: string }[];
  onChange: (value: T) => void;
  disabled?: boolean;
  problem?: string;
}) {
  return (
    <fieldset id={id} tabIndex={-1} disabled={disabled} className="flex min-w-0 flex-col gap-2 outline-none scroll-mt-6" aria-describedby={`${id}-error`}>
      <legend className="mb-1.5 text-sm font-medium">{legend}</legend>
      <div className="grid gap-2 sm:grid-cols-3">
        {options.map((option) => (
          <label
            key={option.value}
            className="flex min-h-11 cursor-pointer flex-col gap-0.5 rounded-xl border border-black/10 p-3 text-sm transition has-[:checked]:border-accent has-[:checked]:bg-accent-soft/50 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-accent has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-60"
          >
            <span className="flex items-center gap-2 font-medium">
              <input
                type="radio"
                name={name}
                value={option.value}
                checked={value === option.value}
                onChange={() => onChange(option.value)}
                className="h-4 w-4 accent-[var(--accent)]"
              />
              {option.title}
            </span>
            <span className="text-xs opacity-70">{option.text}</span>
          </label>
        ))}
      </div>
      <FieldProblem id={`${id}-error`} text={problem} />
    </fieldset>
  );
}

/** Состояние секции: «Заполнено» / «Нужно заполнить» / «Не добавлено» / «Выключена» */
export function SectionChip({ state, strict }: { state: Pick<SectionState, "status" | "label">; strict: boolean }) {
  const tone = state.status === "filled" ? "ok" : state.status === "missing" ? "warn" : "muted";
  // Нужно заполнить у показанной услуги — красным: без этого её не сохранить
  if (state.status === "missing" && strict) {
    return <span className="inline-block whitespace-nowrap rounded-full bg-red-100 px-2.5 py-0.5 text-xs font-medium text-red-800">{state.label}</span>;
  }
  return <Chip tone={tone}>{state.label}</Chip>;
}

/** Подсказка-счётчик короткого описания карточки — общая для ключевой и расширенной */
export function cardTeaserHint(length: number, legacy: boolean): string {
  const base = `Кратко опишите услугу одним предложением. Не больше ${SERVICE_PUBLIC_LIMITS.cardTeaserMax} символов, сейчас ${length}.`;
  return legacy ? `${base} Прежний текст длиннее: он сохранён и показывается целиком, но его стоит сократить.` : base;
}
