"use client";

import { useRef, type KeyboardEvent, type ReactNode } from "react";

export interface TabItem<T extends string> {
  id: T;
  label: string;
  /** Число блокирующих проблем — красная метка у вкладки */
  problems?: number;
}

/**
 * Вкладки по WAI-ARIA: одна выбрана, остальные не в порядке Tab (roving tabindex), стрелки / Home / End
 * переключают. Панели невыбранных вкладок остаются в разметке с `hidden` — это не даёт им попасть в Tab,
 * не мешает отправке и не убивает загрузки фото, идущие внутри.
 */
export function TabList<T extends string>({
  label,
  idPrefix,
  tabs,
  active,
  onChange,
  size = "md",
}: {
  label: string;
  idPrefix: string;
  tabs: TabItem<T>[];
  active: T;
  onChange: (id: T) => void;
  size?: "md" | "sm";
}) {
  const refs = useRef(new Map<T, HTMLButtonElement>());

  function onKeyDown(event: KeyboardEvent, index: number) {
    let target = index;
    if (event.key === "ArrowRight") target = (index + 1) % tabs.length;
    else if (event.key === "ArrowLeft") target = (index - 1 + tabs.length) % tabs.length;
    else if (event.key === "Home") target = 0;
    else if (event.key === "End") target = tabs.length - 1;
    else return;
    event.preventDefault();
    const next = tabs[target]!;
    onChange(next.id);
    refs.current.get(next.id)?.focus();
  }

  return (
    <div role="tablist" aria-label={label} className={`flex gap-1 overflow-x-auto ${size === "md" ? "border-b border-black/10" : ""}`}>
      {tabs.map((tab, index) => {
        const selected = tab.id === active;
        return (
          <button
            key={tab.id}
            ref={(el) => {
              if (el) refs.current.set(tab.id, el);
              else refs.current.delete(tab.id);
            }}
            type="button"
            role="tab"
            id={`${idPrefix}-tab-${tab.id}`}
            aria-selected={selected}
            aria-controls={`${idPrefix}-panel-${tab.id}`}
            tabIndex={selected ? 0 : -1}
            onClick={() => onChange(tab.id)}
            onKeyDown={(event) => onKeyDown(event, index)}
            className={
              size === "md"
                ? `-mb-px inline-flex min-h-11 items-center gap-2 whitespace-nowrap border-b-2 px-4 text-sm font-medium transition ${
                    selected ? "border-accent text-foreground" : "border-transparent opacity-70 hover:opacity-100"
                  }`
                : `inline-flex min-h-10 items-center gap-2 whitespace-nowrap rounded-xl border px-4 text-sm font-medium transition ${
                    selected ? "border-accent bg-accent-soft/50" : "border-black/10 hover:bg-accent-soft/40"
                  }`
            }
          >
            {tab.label}
            {tab.problems ? (
              <span className="inline-flex min-w-5 items-center justify-center rounded-full bg-red-600 px-1.5 text-[11px] font-semibold leading-5 text-white" title="Нужно исправить">
                <span aria-hidden>{tab.problems}</span>
                <span className="sr-only">: нужно исправить — {tab.problems}</span>
              </span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}

export function TabPanel({ idPrefix, id, active, children }: { idPrefix: string; id: string; active: boolean; children: ReactNode }) {
  return (
    <div role="tabpanel" id={`${idPrefix}-panel-${id}`} aria-labelledby={`${idPrefix}-tab-${id}`} hidden={!active} className="flex min-w-0 flex-col gap-4">
      {children}
    </div>
  );
}
