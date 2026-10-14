"use client";

import type { ReactNode } from "react";
import { SectionChip } from "@/components/admin/services/editor/FormBits";
import type { SectionState } from "@/lib/serviceEditorDraft";

/**
 * Сворачиваемая секция страницы. Содержимое свёрнутой секции остаётся в разметке с `hidden`: поля не
 * попадают в Tab, а загрузки фото внутри не прерываются. Заголовок — кнопка (`id` — якорь для «Перейти»).
 */
export function Collapsible({
  id,
  title,
  state,
  strict,
  open,
  onToggle,
  children,
}: {
  id: string;
  title: string;
  state: SectionState;
  /** Услуга будет показана на сайте: «Нужно заполнить» — красное */
  strict: boolean;
  open: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  return (
    <section className="rounded-xl border border-black/10">
      <h3 className="m-0">
        <button
          id={id}
          type="button"
          aria-expanded={open}
          aria-controls={`${id}-body`}
          onClick={onToggle}
          className="flex w-full min-h-12 flex-wrap items-center gap-x-3 gap-y-1 rounded-xl px-4 py-2.5 text-left transition hover:bg-accent-soft/40"
        >
          <span className="text-sm font-medium">{title}</span>
          <SectionChip state={state} strict={strict} />
          <span className="min-w-0 flex-1 truncate text-xs opacity-60">{state.summary}</span>
          <span aria-hidden className={`text-xs transition-transform ${open ? "rotate-180" : ""}`}>
            ▾
          </span>
        </button>
      </h3>
      <div id={`${id}-body`} hidden={!open} className="flex min-w-0 flex-col gap-4 border-t border-black/10 p-4">
        {children}
      </div>
    </section>
  );
}
