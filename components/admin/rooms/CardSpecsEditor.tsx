"use client";

import { FieldProblem } from "@/components/ui/FieldProblem";
import { useEffect, useRef, useState } from "react";
import { fieldClass, secondaryButton } from "@/components/admin/rooms/roomAdmin";
import { roomCardSpecIcons } from "@/components/room-card/RoomCardIcons";
import { DragHandle, useDragReorder } from "@/components/admin/services/reorder";
import { reorderByIds } from "@/lib/reorderList";
import type { CardSpecForm } from "@/lib/roomEditorDraft";
import {
  ROOM_CARD_SPEC_TYPES,
  ROOM_CARD_SPEC_VALUE_MAX,
  ROOM_CARD_SPECS_MAX,
  formatCapacity,
  isAutoSpec,
  roomCardSpecType,
  type RoomCardSpecKey,
} from "@/lib/roomCardSpecs";

export type { CardSpecForm };

const iconButton =
  "inline-flex h-8 w-8 items-center justify-center rounded-lg border border-black/10 text-sm transition hover:bg-accent-soft/60 disabled:opacity-40 disabled:hover:bg-transparent";

/**
 * Характеристики первого уровня на карточке номера: 0–4 типа из фиксированной библиотеки
 * (lib/roomCardSpecs.ts) в выбранном порядке. Подпись и иконка системные; ручное значение вводит
 * владелец (с подсказкой типа), Вместимость берётся из системной вместимости категории. Входит в
 * общую форму категории и сохраняется её кнопкой «Сохранить»; лимит и пустые значения проверяет
 * и сервер (lib/db/rooms.ts).
 */
export function CardSpecsEditor({
  specs,
  onChange,
  capacity,
  problems,
}: {
  specs: CardSpecForm[];
  onChange: (specs: CardSpecForm[]) => void;
  /** Вместимость из формы: что покажет автоматическая характеристика */
  capacity: number | null;
  problems: Partial<Record<RoomCardSpecKey, string>>;
}) {
  const focusKey = useRef<RoomCardSpecKey | null>(null);
  const [announce, setAnnounce] = useState("");
  const chosen = new Set(specs.map((spec) => spec.key));
  const available = ROOM_CARD_SPEC_TYPES.filter((type) => !chosen.has(type.key));
  const full = specs.length >= ROOM_CARD_SPECS_MAX;

  // Новая характеристика: курсор — в её поле значения (у автоматической — на её строку)
  useEffect(() => {
    if (!focusKey.current) return;
    document.getElementById(`card-spec-${focusKey.current}`)?.focus();
    focusKey.current = null;
  });

  function add(key: RoomCardSpecKey) {
    if (full) return;
    onChange([...specs, { key, value: "" }]);
    focusKey.current = key;
    setAnnounce(`Добавлено: «${roomCardSpecType(key).label}»`);
  }

  function remove(index: number) {
    const label = roomCardSpecType(specs[index].key).label;
    onChange(specs.filter((_, i) => i !== index));
    setAnnounce(`Убрано: «${label}»`);
  }

  // Перетаскивание за ручку: порядок меняет только черновик формы категории
  const drag = useDragReorder({
    listId: "card-specs",
    ids: specs.map((spec) => spec.key),
    disabled: false,
    onReorder: (next) => {
      onChange(reorderByIds(specs, next, (spec) => spec.key));
      setAnnounce(`Порядок характеристик изменён. Первая — «${roomCardSpecType(next[0] as RoomCardSpecKey).label}»`);
    },
  });

  function move(index: number, delta: -1 | 1) {
    const target = index + delta;
    if (target < 0 || target >= specs.length) return;
    const next = [...specs];
    [next[index], next[target]] = [next[target], next[index]];
    onChange(next);
    setAnnounce(`«${roomCardSpecType(next[target].key).label}» — ${target + 1}-я из ${next.length}`);
  }

  return (
    <div id="field-card-specs" className="flex flex-col gap-3 scroll-mt-6">
      <div>
        <h3 className="text-sm font-medium">Характеристики на карточке</h3>
        <p className="text-xs opacity-60 max-w-3xl">
          До {ROOM_CARD_SPECS_MAX} основных параметров для быстрого сравнения номеров; порядок — как в списке. Оснащение
          (кондиционер, мини-бар, сейф) отмечайте во вкладке «Удобства». Ни одной — блока на карточке нет.
        </p>
      </div>

      {specs.length > 0 && (
        <ol className="flex flex-col gap-1.5">
          {specs.map((spec, index) => {
            const type = roomCardSpecType(spec.key);
            const Icon = roomCardSpecIcons[spec.key];
            const auto = isAutoSpec(spec.key);
            const inputId = `card-spec-${spec.key}`;
            return (
              <li
                key={spec.key}
                {...drag.rowProps(spec.key)}
                className={`rounded-xl border border-black/10 bg-background px-3 py-2 flex flex-col gap-1.5 sm:flex-row sm:items-start sm:gap-3 ${drag.rowClass(spec.key)}`}
              >
                <div className="flex items-center gap-2 sm:w-52 sm:shrink-0 sm:pt-0.5">
                  <DragHandle label={type.label} props={drag.handleProps(spec.key)} />
                  <span className="text-xs tabular-nums opacity-50 w-4">{index + 1}</span>
                  <Icon aria-hidden className="h-[18px] w-[18px] shrink-0 text-accent" />
                  {auto ? (
                    <span className="text-sm font-medium">{type.label}</span>
                  ) : (
                    <label htmlFor={inputId} className="text-sm font-medium">
                      {type.label}
                    </label>
                  )}
                </div>
                <div className="min-w-0 flex-1 flex flex-col gap-1">
                  {auto ? (
                    <p id={inputId} tabIndex={-1} className="py-1.5 text-sm outline-none">
                      {capacity !== null ? formatCapacity(capacity) : "появится, когда будет заполнена вместимость"}
                    </p>
                  ) : (
                    <input
                      id={inputId}
                      value={spec.value}
                      maxLength={ROOM_CARD_SPEC_VALUE_MAX}
                      onChange={(e) => onChange(specs.map((s, i) => (i === index ? { ...s, value: e.target.value } : s)))}
                      aria-invalid={problems[spec.key] ? true : undefined}
                      aria-describedby={`${inputId}-hint`}
                      className={`${fieldClass} py-1.5`}
                    />
                  )}
                  <p id={`${inputId}-hint`} className="text-xs opacity-60">
                    {type.hint}
                    <FieldProblem id={`${inputId}-problem`} text={problems[spec.key]} />
                  </p>
                </div>
                <div className="flex gap-1 sm:pt-0.5">
                  <button type="button" onClick={() => move(index, -1)} disabled={index === 0} aria-label={`Выше: «${type.label}»`} className={iconButton}>
                    ↑
                  </button>
                  <button
                    type="button"
                    onClick={() => move(index, 1)}
                    disabled={index === specs.length - 1}
                    aria-label={`Ниже: «${type.label}»`}
                    className={iconButton}
                  >
                    ↓
                  </button>
                  <button type="button" onClick={() => remove(index)} aria-label={`Убрать «${type.label}»`} title="Убрать" className={`${iconButton} text-red-700`}>
                    <span aria-hidden>✕</span>
                  </button>
                </div>
              </li>
            );
          })}
        </ol>
      )}

      {available.length > 0 && (
        <div className="flex flex-col gap-1.5">
          <p className="text-sm font-medium" id="card-spec-add-label">
            Добавить характеристику
          </p>
          {full ? (
            <p className="text-xs opacity-60">Выбрано {ROOM_CARD_SPECS_MAX} — больше нельзя. Уберите одну, чтобы добавить другую.</p>
          ) : (
            <div role="group" aria-labelledby="card-spec-add-label" className="flex flex-wrap gap-2">
              {available.map((type) => {
                const Icon = roomCardSpecIcons[type.key];
                return (
                  <button key={type.key} type="button" onClick={() => add(type.key)} className={`${secondaryButton} inline-flex items-center gap-2`}>
                    <Icon aria-hidden className="h-4 w-4 text-accent" />
                    {type.label}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}
      <p aria-live="polite" className="sr-only">
        {announce}
      </p>
    </div>
  );
}
