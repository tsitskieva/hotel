"use client";

import { useEffect, useRef, useState } from "react";
import { formatServiceCost } from "@/components/booking/formatting";
import { fieldClass } from "@/components/admin/rooms/roomAdmin";
import { DragHandle, useDragReorder } from "@/components/admin/services/reorder";
import { reorderByIds } from "@/lib/reorderList";
import { serviceFactIcons } from "@/components/services/ServiceIcons";
import type { FactForm } from "@/lib/serviceEditorDraft";
import { SERVICE_FACTS_MAX, SERVICE_FACT_TYPES, SERVICE_FACT_VALUE_MAX, serviceFactType, type ServiceFactKey } from "@/lib/serviceFacts";
import type { ServiceUnit } from "@/types";

export type ServiceFactForm = FactForm;

const iconButton =
  "inline-flex h-9 w-9 items-center justify-center rounded-lg border border-black/10 text-sm transition hover:bg-accent-soft/60 disabled:opacity-40 disabled:hover:bg-transparent";
const addButton =
  "inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-black/10 px-3 text-sm transition hover:bg-accent-soft/60 disabled:opacity-50";

/** Набор фактов в форме: лимиты, заголовок и префикс id полей */
export interface FactSet {
  /** id блока (якорь ошибок) */
  id: string;
  idPrefix: string;
  title: string;
  /** Короткое пояснение под заголовком */
  intro?: string;
  max: number;
  valueMax: number;
  /** Уточнение для чтения с экрана у кнопок «Добавить» — когда на странице два набора */
  addSuffix?: string;
}

const DEFAULT_SET: FactSet = {
  id: "field-facts",
  idPrefix: "service-fact",
  title: "Факты",
  max: SERVICE_FACTS_MAX,
  valueMax: SERVICE_FACT_VALUE_MAX,
};

/** Пример значения типа — placeholder поля */
const FACT_HINTS: Record<ServiceFactKey, string> = {
  hours: "Например: Ежедневно 7:30–11:00",
  price: "Например: от 1 500 ₽",
  booking: "Например: По предварительной заявке",
  capacity: "Например: До 20 гостей",
  location: "Например: 2 этаж, во дворе",
  duration: "Например: 60 минут",
  age: "Например: С 18 лет",
  availability: "Например: На стойке и в мессенджерах",
  restriction: "Например: Количество мест ограничено",
  bring: "Например: Купальник, сменная обувь",
};

/**
 * Факты услуги на сайте: типы из фиксированного справочника (lib/serviceFacts.ts) в выбранном
 * порядке, компактными строками «тип — значение — порядок». Подпись и иконка системные, значение
 * вводит владелец. «Стоимость» у услуги, которая предлагается в заявке, не вводится — показывается
 * цена заявки (одна цена на сайте и в заявке); у непредлагаемой — вводится. Входит в общий черновик
 * и сохраняется его кнопкой «Сохранить»; лимит, повтор и значения проверяет и сервер.
 *
 * Порядок меняют за ручку (общий механизм перетаскивания) и кнопками ↑/↓ (клавиатура, touch); меняется только черновик. Строка перестраивается на узкой ширине: подпись и кнопки
 * сверху, поле значения на всю ширину ниже.
 */
export function ServiceFactsEditor({
  note,
  facts,
  onChange,
  isActive,
  price,
  unit,
  problems,
  set = DEFAULT_SET,
}: {
  /** Где эти факты видны на сайте при нынешних настройках услуги */
  note?: string;
  facts: ServiceFactForm[];
  onChange: (facts: ServiceFactForm[]) => void;
  /** «Предлагать в заявке» из формы: от него зависит «Стоимость» */
  isActive: boolean;
  /** Цена и способ расчёта из формы — что покажет автоматическая «Стоимость» */
  price: number | null;
  unit: ServiceUnit;
  problems: Partial<Record<ServiceFactKey, string>>;
  set?: FactSet;
}) {
  const focusKey = useRef<ServiceFactKey | null>(null);
  const [announce, setAnnounce] = useState("");
  const chosen = new Set(facts.map((fact) => fact.key));
  const available = SERVICE_FACT_TYPES.filter((type) => !chosen.has(type.key));
  const full = facts.length >= set.max;

  useEffect(() => {
    if (!focusKey.current) return;
    document.getElementById(`${set.idPrefix}-${focusKey.current}`)?.focus();
    focusKey.current = null;
  });

  function add(key: ServiceFactKey) {
    if (full) return;
    onChange([...facts, { key, value: "" }]);
    focusKey.current = key;
    setAnnounce(`Добавлено: «${serviceFactType(key).label}»`);
  }

  function remove(index: number) {
    const label = serviceFactType(facts[index]!.key).label;
    onChange(facts.filter((_, i) => i !== index));
    setAnnounce(`Убрано: «${label}»`);
  }

  // Перетаскивание за ручку: порядок меняет только черновик формы услуги
  const drag = useDragReorder({
    listId: set.id,
    ids: facts.map((fact) => fact.key),
    disabled: false,
    onReorder: (next) => {
      onChange(reorderByIds(facts, next, (fact) => fact.key));
      setAnnounce(`Порядок изменён. Первый — «${serviceFactType(next[0] as ServiceFactKey).label}»`);
    },
  });

  function move(index: number, delta: -1 | 1) {
    const target = index + delta;
    if (target < 0 || target >= facts.length) return;
    const next = [...facts];
    [next[index], next[target]] = [next[target]!, next[index]!];
    onChange(next);
    setAnnounce(`«${serviceFactType(next[target]!.key).label}» — ${target + 1}-я из ${next.length}`);
  }

  return (
    <div id={set.id} tabIndex={-1} className="flex flex-col gap-2 outline-none scroll-mt-6">
      <div className="flex flex-wrap items-baseline gap-x-3">
        <h3 className="text-sm font-medium">{set.title}</h3>
        <span className="text-xs opacity-60">
          {facts.length} из {set.max}
        </span>
      </div>
      {(set.intro || note) && (
        <p className="text-xs opacity-60 max-w-3xl">
          {set.intro}
          {set.intro && note ? " " : ""}
          {note}
        </p>
      )}

      {facts.length > 0 && (
        <ol className="flex flex-col gap-2">
          {facts.map((fact, index) => {
            const type = serviceFactType(fact.key);
            const Icon = serviceFactIcons[type.icon];
            const auto = isActive && type.source === "booking_price";
            const inputId = `${set.idPrefix}-${fact.key}`;
            return (
              <li key={fact.key} {...drag.rowProps(fact.key)} className={`rounded-xl border border-black/10 bg-background p-2.5 ${drag.rowClass(fact.key)}`}>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-2 sm:flex-nowrap">
                  <div className="flex min-h-9 min-w-0 flex-1 items-center gap-2 sm:w-56 sm:flex-none sm:shrink-0">
                    <DragHandle label={type.label} props={drag.handleProps(fact.key)} />
                    <span className="w-4 text-xs tabular-nums opacity-50">{index + 1}</span>
                    <Icon aria-hidden className="h-[18px] w-[18px] shrink-0 text-accent" />
                    {auto ? (
                      <span className="text-sm font-medium">{type.label}</span>
                    ) : (
                      <label htmlFor={inputId} className="text-sm font-medium">
                        {type.label}
                      </label>
                    )}
                  </div>
                  <div className="order-last w-full min-w-0 sm:order-none sm:w-auto sm:flex-1">
                    {auto ? (
                      <p id={inputId} tabIndex={-1} className="py-2 text-sm outline-none">
                        {price !== null ? formatServiceCost({ price, unit }) : "появится, когда будет выбрана стоимость в заявке"}
                        <span className="ml-2 text-xs opacity-60">из заявки</span>
                      </p>
                    ) : (
                      <input
                        id={inputId}
                        value={fact.value}
                        maxLength={set.valueMax}
                        placeholder={type.source === "booking_price" ? "Укажите стоимость для сайта" : FACT_HINTS[fact.key]}
                        onChange={(e) => onChange(facts.map((f, i) => (i === index ? { ...f, value: e.target.value } : f)))}
                        aria-invalid={problems[fact.key] ? true : undefined}
                        aria-describedby={problems[fact.key] ? `${inputId}-error` : undefined}
                        className={fieldClass}
                      />
                    )}
                  </div>
                  <div className="flex shrink-0 gap-1.5">
                    <button type="button" onClick={() => move(index, -1)} disabled={index === 0} aria-label={`Выше: «${type.label}»`} className={iconButton}>
                      <span aria-hidden>↑</span>
                    </button>
                    <button type="button" onClick={() => move(index, 1)} disabled={index === facts.length - 1} aria-label={`Ниже: «${type.label}»`} className={iconButton}>
                      <span aria-hidden>↓</span>
                    </button>
                    <button type="button" onClick={() => remove(index)} aria-label={`Убрать «${type.label}»`} className={`${iconButton} text-red-700`}>
                      <span aria-hidden>✕</span>
                    </button>
                  </div>
                </div>
                {problems[fact.key] && (
                  <p id={`${inputId}-error`} className="mt-1.5 text-xs text-red-600">
                    {problems[fact.key]}
                  </p>
                )}
              </li>
            );
          })}
        </ol>
      )}

      {available.length > 0 &&
        (full ? (
          <p className="text-xs opacity-60">Выбрано {set.max} — больше нельзя. Уберите один, чтобы добавить другой.</p>
        ) : (
          <div role="group" aria-label={`Добавить факт${set.addSuffix ? ` ${set.addSuffix}` : ""}`} className="flex flex-wrap items-center gap-1.5">
            <span className="text-xs opacity-60">Добавить:</span>
            {available.map((type) => {
              const Icon = serviceFactIcons[type.icon];
              return (
                <button key={type.key} type="button" onClick={() => add(type.key)} className={addButton}>
                  <Icon aria-hidden className="h-4 w-4 text-accent" />
                  {type.label}
                  {set.addSuffix && <span className="sr-only"> {set.addSuffix}</span>}
                </button>
              );
            })}
          </div>
        ))}
      <p aria-live="polite" className="sr-only">
        {announce}
      </p>
    </div>
  );
}
