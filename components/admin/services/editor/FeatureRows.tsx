"use client";

import Image from "next/image";
import { useEffect, useRef, useState } from "react";
import { secondaryButton } from "@/components/admin/rooms/roomAdmin";
import { FeatureDialog } from "@/components/admin/services/editor/FeatureDialog";
import { DragHandle, useDragReorder } from "@/components/admin/services/reorder";
import { reorderByIds } from "@/lib/reorderList";
import { EXPANDED_LIMITS } from "@/lib/serviceExpanded";
import { nextFeatureKey, type FeatureForm } from "@/lib/serviceEditorDraft";

const iconButton =
  "inline-flex h-9 w-9 items-center justify-center rounded-lg border border-black/10 text-sm transition hover:bg-accent-soft/60 disabled:opacity-40 disabled:hover:bg-transparent";

/** Чего не хватает пункту для показа — для метки в строке */
function missingOf(feature: FeatureForm): string[] {
  const missing: string[] = [];
  if (feature.title.trim() === "") missing.push("нет названия");
  if (feature.description.trim() === "") missing.push("нет описания");
  if (feature.photo === null) missing.push("нет фото");
  return missing;
}

/**
 * Возможности компактными строками: ручка и номер, миниатюра, название, пометки недостающего, порядок за ручку и кнопками ↑/↓,
 * «Изменить» (окно с копией пункта) и «Убрать». До шести. Всё это — правки общего черновика: ничего не
 * сохраняется, пока владелец не нажмёт «Сохранить».
 */
export function FeatureRows({
  features,
  onChange,
  shown,
  disabled,
}: {
  features: FeatureForm[];
  onChange: (update: (features: FeatureForm[]) => FeatureForm[]) => void;
  /** После сохранения услуга будет показана на сайте: недостающее — красным */
  shown: boolean;
  disabled?: boolean;
}) {
  // Какой пункт правится в окне: ключ существующего или новый
  const [editing, setEditing] = useState<{ feature: FeatureForm; isNew: boolean } | null>(null);
  const [announce, setAnnounce] = useState("");
  const returnFocus = useRef<string | null>(null);
  const full = features.length >= EXPANDED_LIMITS.featuresMax;

  // Окно закрылось — фокус возвращается на кнопку, которая его открыла
  useEffect(() => {
    if (editing || !returnFocus.current) return;
    const id = returnFocus.current;
    returnFocus.current = null;
    requestAnimationFrame(() => document.getElementById(id)?.focus());
  }, [editing]);

  // Перетаскивание за ручку: порядок меняет только общий черновик, запроса нет
  const drag = useDragReorder({
    listId: "expanded-features",
    ids: features.map((feature) => String(feature.key)),
    disabled: Boolean(disabled),
    onReorder: (next) => {
      onChange((current) => reorderByIds(current, next, (feature) => String(feature.key)));
      setAnnounce("Порядок возможностей изменён");
    },
  });

  function move(index: number, delta: -1 | 1) {
    onChange((current) => {
      const target = index + delta;
      if (target < 0 || target >= current.length) return current;
      const next = [...current];
      [next[index], next[target]] = [next[target]!, next[index]!];
      return next;
    });
    setAnnounce(`Возможность ${index + 1} — теперь ${index + delta + 1}-я`);
  }

  function apply(feature: FeatureForm, isNew: boolean) {
    onChange((current) => {
      if (isNew) return current.length >= EXPANDED_LIMITS.featuresMax ? current : [...current, feature];
      return current.map((item) => (item.key === feature.key ? feature : item));
    });
    setAnnounce(isNew ? "Возможность добавлена в черновик" : "Изменения возможности применены к черновику");
    setEditing(null);
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-baseline gap-x-3">
        <h4 className="text-sm font-medium">Возможности</h4>
        <span className="text-xs opacity-60">
          {features.length} из {EXPANDED_LIMITS.featuresMax}, нужно от {EXPANDED_LIMITS.featuresMin}
        </span>
      </div>
      {features.length === 0 && <p className="text-xs opacity-60">Возможностей нет.</p>}
      <ol className="flex flex-col gap-2">
        {features.map((feature, index) => {
          const missing = missingOf(feature);
          const label = feature.title.trim() || `Возможность ${index + 1}`;
          // Номер строки, а не ключ в форме: ключи нумерует счётчик модуля, на сервере и в браузере он расходится
          const editId = `feature-edit-${index}`;
          return (
            <li
              key={feature.key}
              {...drag.rowProps(String(feature.key))}
              className={`flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border border-black/10 bg-background p-2.5 sm:flex-nowrap ${drag.rowClass(String(feature.key))}`}
            >
              <DragHandle label={label} props={drag.handleProps(String(feature.key))} />
              <span className="w-4 text-xs tabular-nums opacity-50">{index + 1}</span>
              <div className="relative h-11 w-14 shrink-0 overflow-hidden rounded-md bg-black/5">
                {feature.photo && <Image src={feature.photo.path} alt="" fill sizes="56px" unoptimized={feature.photo.path.endsWith(".svg")} className="object-cover" />}
              </div>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">{feature.title.trim() || "Без названия"}</p>
                <p className="truncate text-xs opacity-60">
                  {feature.description.trim() || "Описание не задано"}
                  {feature.fact.trim() && ` · ${feature.fact.trim()}`}
                </p>
                {missing.length > 0 && <p className={`text-xs ${shown ? "text-red-600" : "text-amber-800"}`}>Для показа не хватает: {missing.join(", ")}</p>}
              </div>
              <div className="flex shrink-0 flex-wrap gap-1.5">
                <button type="button" onClick={() => move(index, -1)} disabled={disabled || index === 0} aria-label={`Выше: ${label}`} className={iconButton}>
                  <span aria-hidden>↑</span>
                </button>
                <button type="button" onClick={() => move(index, 1)} disabled={disabled || index === features.length - 1} aria-label={`Ниже: ${label}`} className={iconButton}>
                  <span aria-hidden>↓</span>
                </button>
                <button
                  id={editId}
                  type="button"
                  disabled={disabled}
                  onClick={() => {
                    returnFocus.current = editId;
                    setEditing({ feature, isNew: false });
                  }}
                  className={secondaryButton}
                >
                  Изменить<span className="sr-only">: {label}</span>
                </button>
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => {
                    onChange((current) => current.filter((item) => item.key !== feature.key));
                    setAnnounce(`Убрана из черновика: ${label}`);
                    // Убранная строка уносит фокус с собой — возвращаем его на «Добавить возможность»
                    setTimeout(() => document.getElementById("feature-add")?.focus(), 0);
                  }}
                  className={`${secondaryButton} text-red-700`}
                >
                  Убрать<span className="sr-only">: {label}</span>
                </button>
              </div>
            </li>
          );
        })}
      </ol>
      <div>
        <button
          id="feature-add"
          type="button"
          disabled={disabled || full}
          onClick={() => {
            returnFocus.current = "feature-add";
            setEditing({ feature: { key: nextFeatureKey(), title: "", description: "", fact: "", photo: null }, isNew: true });
          }}
          className={secondaryButton}
        >
          Добавить возможность
        </button>
        {full && <span className="ml-3 text-xs opacity-60">Больше {EXPANDED_LIMITS.featuresMax} нельзя.</span>}
      </div>
      <p aria-live="polite" className="sr-only">
        {announce}
      </p>
      {editing && <FeatureDialog key={editing.feature.key} initial={editing.feature} isNew={editing.isNew} shown={shown} onApply={(feature) => apply(feature, editing.isNew)} onClose={() => setEditing(null)} />}
    </div>
  );
}
