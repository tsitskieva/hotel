"use client";

import { useEffect, useRef, useState } from "react";
import { formatServiceCost } from "@/components/booking/formatting";
import { fieldClass, secondaryButton } from "@/components/admin/rooms/roomAdmin";
import { serviceFactIcons } from "@/components/services/ServiceIcons";
import { SERVICE_FACTS_MAX, SERVICE_FACT_TYPES, SERVICE_FACT_VALUE_MAX, serviceFactType, type ServiceFactKey } from "@/lib/serviceFacts";
import type { ServiceUnit } from "@/types";

/** Факт в форме: у «Стоимости» предлагаемой услуги значение не вводится (пустая строка) */
export interface ServiceFactForm {
  key: ServiceFactKey;
  value: string;
}

const iconButton =
  "inline-flex h-9 w-9 items-center justify-center rounded-lg border border-black/10 text-sm transition hover:bg-accent-soft/60 disabled:opacity-40 disabled:hover:bg-transparent";

/** Набор фактов в форме: лимиты, заголовок и префикс id полей */
export interface FactSet {
  /** id блока (якорь ошибок) */
  id: string;
  idPrefix: string;
  title: string;
  /** Пояснение под заголовком; нет — стандартное про факты услуги */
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

/** Подсказка к значению типа: что сюда писать */
const FACT_HINTS: Record<ServiceFactKey, string> = {
  hours: "Например: Ежедневно 7:30–11:00, 24/7, Круглосуточно",
  price: "Например: от 1 500 ₽, бесплатно для гостей",
  booking: "Например: По предварительной заявке, Запись на стойке",
  capacity: "Например: До 20 гостей, 4 места",
  location: "Например: 2 этаж, Во дворе отеля",
  duration: "Например: 60 минут, 1–2 часа",
  age: "Например: С 18 лет, Дети до 6 лет — бесплатно",
  availability: "Например: На стойке и в мессенджерах",
  restriction: "Например: Количество мест ограничено",
  bring: "Например: Купальник, сменная обувь",
};

/**
 * Факты услуги на сайте (шаг C3): 0–4 типа из фиксированного справочника (lib/serviceFacts.ts) в
 * выбранном порядке. Подпись и иконка системные, значение вводит владелец. «Стоимость» у услуги,
 * которая предлагается в заявке, не вводится — показывается цена заявки (одна цена на сайте и в
 * заявке); у непредлагаемой — вводится. Входит в общую форму и сохраняется её кнопкой «Сохранить»;
 * лимит, повтор и значения проверяет и сервер (lib/servicePublicRules.ts, lib/db/services.ts).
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
  /**
   * Какой набор правится: по умолчанию — факты услуги. Второй набор с тем же справочником (C8,
   * «Полезно знать» расширенной) — свои лимиты, заголовок и id полей, чтобы не совпасть с первым
   */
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

  function move(index: number, delta: -1 | 1) {
    const target = index + delta;
    if (target < 0 || target >= facts.length) return;
    const next = [...facts];
    [next[index], next[target]] = [next[target]!, next[index]!];
    onChange(next);
    setAnnounce(`«${serviceFactType(next[target]!.key).label}» — ${target + 1}-я из ${next.length}`);
  }

  return (
    <div id={set.id} className="flex flex-col gap-3 scroll-mt-6">
      <div>
        <h3 className="text-sm font-medium">{set.title}</h3>
        <p className="text-xs opacity-60 max-w-3xl">
          {set.intro ??
            `До ${set.max} коротких фактов: время работы, запись, ограничения. Подпись и иконка — готовые, порядок — как в списке. Ни одного не выбрано — фактов на сайте нет.`}
          {note && ` ${note}`}
        </p>
      </div>

      {facts.length > 0 && (
        <ol className="flex flex-col gap-2">
          {facts.map((fact, index) => {
            const type = serviceFactType(fact.key);
            const Icon = serviceFactIcons[type.icon];
            const auto = isActive && type.source === "booking_price";
            const inputId = `${set.idPrefix}-${fact.key}`;
            return (
              <li key={fact.key} className="rounded-xl border border-black/10 p-3 flex flex-col gap-2 sm:flex-row sm:items-start sm:gap-3">
                <div className="flex items-center gap-2 sm:w-56 sm:shrink-0 sm:pt-2.5">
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
                    <p id={inputId} tabIndex={-1} className="py-2.5 text-sm outline-none">
                      {price !== null ? formatServiceCost({ price, unit }) : "появится, когда будет выбрана стоимость в заявке"}
                    </p>
                  ) : (
                    <input
                      id={inputId}
                      value={fact.value}
                      maxLength={set.valueMax}
                      onChange={(e) => onChange(facts.map((f, i) => (i === index ? { ...f, value: e.target.value } : f)))}
                      aria-invalid={problems[fact.key] ? true : undefined}
                      aria-describedby={`${inputId}-hint`}
                      className={fieldClass}
                    />
                  )}
                  <p id={`${inputId}-hint`} className={problems[fact.key] ? "text-xs text-red-600" : "text-xs opacity-60"}>
                    {problems[fact.key] ??
                      (auto
                        ? "Берётся из стоимости услуги в заявке — отдельно не вводится."
                        : type.source === "booking_price"
                          ? "Услуга не предлагается в заявке — укажите стоимость для сайта сами."
                          : FACT_HINTS[fact.key])}
                  </p>
                </div>
                <div className="flex gap-1.5 sm:pt-1">
                  <button type="button" onClick={() => move(index, -1)} disabled={index === 0} aria-label={`Выше: «${type.label}»`} className={iconButton}>
                    ↑
                  </button>
                  <button
                    type="button"
                    onClick={() => move(index, 1)}
                    disabled={index === facts.length - 1}
                    aria-label={`Ниже: «${type.label}»`}
                    className={iconButton}
                  >
                    ↓
                  </button>
                  <button type="button" onClick={() => remove(index)} className={`${secondaryButton} text-red-700`}>
                    Убрать<span className="sr-only"> «{type.label}»</span>
                  </button>
                </div>
              </li>
            );
          })}
        </ol>
      )}

      {available.length > 0 && (
        <div className="flex flex-col gap-1.5">
          <p className="text-sm font-medium" id={`${set.idPrefix}-add-label`}>
            Добавить факт
          </p>
          {full ? (
            <p className="text-xs opacity-60">Выбрано {set.max} — больше нельзя. Уберите один, чтобы добавить другой.</p>
          ) : (
            <div role="group" aria-labelledby={`${set.idPrefix}-add-label`} className="flex flex-wrap gap-2">
              {available.map((type) => {
                const Icon = serviceFactIcons[type.icon];
                return (
                  <button key={type.key} type="button" onClick={() => add(type.key)} className={`${secondaryButton} inline-flex items-center gap-2`}>
                    <Icon aria-hidden className="h-4 w-4 text-accent" />
                    {type.label}
                    {set.addSuffix && <span className="sr-only"> {set.addSuffix}</span>}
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
