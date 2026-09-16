"use client";

import { useState } from "react";

/**
 * Заметка персонала с явным сохранением — в карточке брони и в карточке гостя.
 * Как именно сохранять, решает родитель: он знает свой API и обновляет своё состояние.
 */
export function NoteEditor({
  id,
  label,
  hint,
  placeholder,
  value,
  onSave,
}: {
  id: string;
  label: string;
  hint: string;
  placeholder?: string;
  /** Сохранённое значение — кнопка активна, только когда черновик от него отличается */
  value: string;
  /** Возвращает сохранённое значение или null, если сохранить не удалось */
  onSave: (draft: string) => Promise<string | null>;
}) {
  const [draft, setDraft] = useState(value);
  const [state, setState] = useState<"idle" | "saving" | "saved" | "error">("idle");

  async function save() {
    setState("saving");
    try {
      const saved = await onSave(draft);
      if (saved === null) return setState("error");
      setDraft(saved);
      setState("saved");
    } catch {
      setState("error");
    }
  }

  return (
    <section className="bg-card rounded-2xl shadow-sm p-5 md:p-6 flex flex-col gap-3">
      <div>
        <label htmlFor={id} className="text-sm font-medium">
          {label}
        </label>
        <p className="text-xs opacity-60">{hint}</p>
      </div>
      <textarea
        id={id}
        rows={4}
        maxLength={2000}
        value={draft}
        onChange={(e) => {
          setDraft(e.target.value);
          setState("idle");
        }}
        placeholder={placeholder}
        className="w-full rounded-xl border border-black/10 bg-background px-3 py-2.5 text-sm outline-none focus:border-accent"
      />
      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={save}
          disabled={state === "saving" || draft.trim() === value}
          className="rounded-xl border border-black/10 px-4 py-2 text-sm hover:bg-accent-soft/60 transition disabled:opacity-50 disabled:hover:bg-transparent"
        >
          {state === "saving" ? "Сохраняем…" : "Сохранить заметку"}
        </button>
        <p aria-live="polite" className="text-sm">
          {state === "saved" && <span className="opacity-60">Сохранено</span>}
          {state === "error" && <span className="text-red-600">Не удалось сохранить заметку</span>}
        </p>
      </div>
    </section>
  );
}
