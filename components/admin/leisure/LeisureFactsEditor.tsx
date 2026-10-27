"use client";

import { fieldClass, secondaryButton } from "@/components/admin/rooms/roomAdmin";
import { MoveButtons } from "@/components/admin/services/ui";
import { FieldProblem } from "@/components/ui/FieldProblem";
import type { FieldValidation } from "@/lib/useFieldValidation";
import {
  LEISURE_CARD_FACTS_MAX,
  LEISURE_FACTS_MAX,
  LEISURE_FACT_LABELS,
  LEISURE_FACT_PLACEMENTS,
  LEISURE_FACT_TYPES,
  LEISURE_LIMITS,
  LEISURE_POPUP_FACTS_MAX,
  LEISURE_TRAVEL_MODES,
  factFieldProblems,
  formatLeisureFact,
  inPopup,
  onCard,
} from "@/lib/leisureFields";
import { moveBy } from "@/lib/reorderList";
import type { LeisureFactPlacement, LeisureFactRecord, LeisureFactType, LeisureTravelMode } from "@/types/leisure";

/**
 * Факты объекта: строки «тип — значение — где показывать». Типы, подписи и значки задаёт система (владелец ничего не придумывает):
 * дорога собирается из минут, способа и «около», остальные — короткий текст. На карточке — не больше двух, в окне — не больше
 * четырёх (факт может стоять в обоих местах). «Особенность» — короткая пометка только для карточки («поездка на день»).
 */

const blankFact = (type: LeisureFactType): LeisureFactRecord => ({
  type,
  placement: type === "highlight" ? "card" : "both",
  text: "",
  minutes: null,
  minutesMax: null,
  mode: type === "travel" ? "car" : null,
  approx: type === "travel",
});

const typeLabel = (type: LeisureFactType) => LEISURE_FACT_LABELS[type] || "Особенность (только карточка)";

export function LeisureFactsEditor({
  facts,
  disabled,
  onChange,
  id,
  validation,
}: {
  facts: LeisureFactRecord[];
  disabled: boolean;
  onChange: (facts: LeisureFactRecord[]) => void;
  id: string;
  /** Общая проверка полей редактора: красная рамка после ухода из поля или попытки сохранить */
  validation: FieldValidation;
}) {
  const cardCount = facts.filter(onCard).length;
  const popupCount = facts.filter(inPopup).length;
  const patch = (index: number, change: Partial<LeisureFactRecord>) => onChange(facts.map((fact, i) => (i === index ? { ...fact, ...change } : fact)));
  const used = new Set(facts.map((fact) => fact.type));

  function changeType(index: number, type: LeisureFactType) {
    patch(index, { ...blankFact(type), placement: facts[index]!.placement === "popup" && type === "highlight" ? "card" : type === "highlight" ? "card" : facts[index]!.placement });
  }

  function move(index: number, delta: -1 | 1) {
    const order = moveBy(
      facts.map((_, i) => String(i)),
      index,
      delta
    );
    if (order) onChange(order.map((i) => facts[Number(i)]!));
  }

  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm opacity-70">
        На карточке: {cardCount} из {LEISURE_CARD_FACTS_MAX} · В окне подробностей: {popupCount} из {LEISURE_POPUP_FACTS_MAX}. Порядок строк — порядок показа.
      </p>
      {facts.length === 0 && <p className="rounded-xl border border-dashed border-black/15 px-4 py-3 text-sm opacity-70">Фактов пока нет — это допустимо.</p>}
      <ul className="flex flex-col gap-3">
        {facts.map((fact, index) => {
          const fid = `${id}-${index}`;
          const problemOf = (field: "minutes" | "minutesMax" | "text") => factFieldProblems(fact).find((problem) => problem.field === field)?.text;
          const bind = (field: "minutes" | "minutesMax" | "text", suffix: string) => ({
            onBlur: () => validation.touch(`${fid}-${suffix}`),
            "aria-invalid": validation.invalid(`${fid}-${suffix}`, problemOf(field)),
            "aria-describedby": `${fid}-${suffix}-problem`,
          });
          const shown = (field: "minutes" | "minutesMax" | "text", suffix: string) => (validation.checked(`${fid}-${suffix}`) ? problemOf(field) : undefined);
          const preview = fact.type === "travel" ? (fact.minutes ? formatLeisureFact(fact) : "") : fact.text.trim();
          return (
            <li key={index} className="flex flex-col gap-2 rounded-xl border border-black/10 p-3">
              <div className="flex flex-wrap items-end gap-2">
                <label className="flex min-w-44 flex-1 flex-col gap-1 text-xs font-medium">
                  Тип
                  <select value={fact.type} disabled={disabled} onChange={(event) => changeType(index, event.target.value as LeisureFactType)} className={fieldClass}>
                    {LEISURE_FACT_TYPES.map((type) => (
                      <option key={type} value={type} disabled={type !== "highlight" && type !== fact.type && used.has(type)}>
                        {typeLabel(type)}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="flex min-w-48 flex-1 flex-col gap-1 text-xs font-medium">
                  Где показывать
                  <select value={fact.placement} disabled={disabled || fact.type === "highlight"} onChange={(event) => patch(index, { placement: event.target.value as LeisureFactPlacement })} className={fieldClass}>
                    {LEISURE_FACT_PLACEMENTS.map((p) => (
                      <option key={p.value} value={p.value}>
                        {p.label}
                      </option>
                    ))}
                  </select>
                </label>
                <MoveButtons title={typeLabel(fact.type)} index={index} count={facts.length} busy={disabled} onMove={(delta) => move(index, delta)} />
                <button type="button" disabled={disabled} onClick={() => onChange(facts.filter((_, i) => i !== index))} className="inline-flex min-h-9 items-center rounded-lg border border-black/10 px-3 text-sm text-red-700 transition hover:bg-red-50 disabled:opacity-50">
                  Убрать<span className="sr-only"> факт «{typeLabel(fact.type)}»</span>
                </button>
              </div>

              {fact.type === "travel" ? (
                <div className="flex flex-wrap items-end gap-2">
                  <label className="flex w-28 flex-col gap-1 text-xs font-medium" htmlFor={`${fid}-min`}>
                    Минут
                    <input id={`${fid}-min`} type="number" min={1} max={1440} value={fact.minutes ?? ""} disabled={disabled} onChange={(event) => patch(index, { minutes: event.target.value === "" ? null : Number(event.target.value) })} {...bind("minutes", "min")} className={fieldClass} />
                  </label>
                  <FieldProblem id={`${fid}-min-problem`} text={shown("minutes", "min")} />
                  <label className="flex w-36 flex-col gap-1 text-xs font-medium" htmlFor={`${fid}-max`}>
                    до (диапазон)
                    <input id={`${fid}-max`} type="number" min={1} max={1440} value={fact.minutesMax ?? ""} disabled={disabled} onChange={(event) => patch(index, { minutesMax: event.target.value === "" ? null : Number(event.target.value) })} className={fieldClass} placeholder="необязательно" {...bind("minutesMax", "max")} />
                  </label>
                  <FieldProblem id={`${fid}-max-problem`} text={shown("minutesMax", "max")} />
                  <label className="flex min-w-40 flex-col gap-1 text-xs font-medium">
                    Как добираться
                    <select value={fact.mode ?? ""} disabled={disabled} onChange={(event) => patch(index, { mode: (event.target.value || null) as LeisureTravelMode | null })} className={fieldClass}>
                      {LEISURE_TRAVEL_MODES.map((m) => (
                        <option key={m.value} value={m.value}>
                          {m.label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="flex min-h-10 items-center gap-2 text-sm">
                    <input type="checkbox" checked={fact.approx} disabled={disabled} onChange={(event) => patch(index, { approx: event.target.checked })} className="h-4 w-4 accent-[var(--accent)]" />
                    «около»
                  </label>
                </div>
              ) : (
                <label className="flex flex-col gap-1 text-xs font-medium" htmlFor={`${fid}-text`}>
                  Значение
                  <input id={`${fid}-text`} value={fact.text} maxLength={LEISURE_LIMITS.factText} disabled={disabled} onChange={(event) => patch(index, { text: event.target.value })} {...bind("text", "text")} className={fieldClass} />
                  <FieldProblem id={`${fid}-text-problem`} text={shown("text", "text")} inLabel />
                </label>
              )}
              {preview && (
                <p className="text-xs opacity-70">
                  Гость увидит: {fact.type === "highlight" || !LEISURE_FACT_LABELS[fact.type] ? preview : `${LEISURE_FACT_LABELS[fact.type]} — ${preview}`}
                </p>
              )}
            </li>
          );
        })}
      </ul>
      <div>
        <button type="button" disabled={disabled || facts.length >= LEISURE_FACTS_MAX} onClick={() => onChange([...facts, blankFact(LEISURE_FACT_TYPES.find((t) => t !== "highlight" && !used.has(t)) ?? "highlight")])} className={secondaryButton}>
          + Добавить факт
        </button>
        {facts.length >= LEISURE_FACTS_MAX && <span className="ml-3 text-sm text-amber-900">Максимум — {LEISURE_FACTS_MAX} фактов.</span>}
      </div>
    </div>
  );
}
