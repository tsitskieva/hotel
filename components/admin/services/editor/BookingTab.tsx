"use client";

import { fieldClass } from "@/components/admin/rooms/roomAdmin";
import { useEditor } from "@/components/admin/services/editor/context";
import { Panel, selectClass, Toggle } from "@/components/admin/services/editor/FormBits";
import { Field } from "@/components/admin/services/serviceAdmin";
import { FieldProblem } from "@/components/ui/FieldProblem";
import { SERVICE_UNITS, UNIT_LABELS } from "@/lib/serviceFields";
import type { ServiceUnit } from "@/types";

/**
 * «В заявке»: предлагается ли услуга гостю в форме заявки и сколько она стоит. Название сюда не
 * дублируется: заявка и письма берут то, что задано на вкладке «Основное». Отдельного названия для заявки
 * в модели нет.
 */
export function BookingTab() {
  const { values, set, result } = useEditor();

  return (
    <Panel>
      <Toggle
        id="field-active"
        checked={values.isActive}
        onChange={(checked) => set("isActive", checked)}
        label="Предлагать гостям в форме заявки"
        hint={
          values.isActive
            ? "Гость может добавить услугу к заявке, а вы — к брони в админке. Место в форме — на экране «Форма заявки»."
            : "Гостю не предлагается; заявки, где она уже выбрана, не меняются. Показ на сайте от этого не зависит."
        }
      />
      {values.isActive && (
        <fieldset id="field-cost-mode" tabIndex={-1} className="flex min-w-0 flex-col gap-3 outline-none scroll-mt-6" aria-describedby="field-cost-hint">
          <legend className="mb-1.5 text-sm font-medium">Стоимость услуги</legend>
          <div className="flex flex-wrap gap-2">
            {(
              [
                ["free", "Бесплатно"],
                ["paid", "Платно"],
              ] as const
            ).map(([mode, label]) => (
              <label
                key={mode}
                className={`inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-xl border border-black/10 px-4 text-sm transition has-[:checked]:border-accent has-[:checked]:bg-accent-soft/50 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-accent ${result.problems.cost ? "border-[var(--field-invalid)]" : ""}`}
              >
                <input
                  type="radio"
                  name="field-cost-mode"
                  value={mode}
                  checked={values.costMode === mode}
                  onChange={() => set("costMode", mode)}
                  aria-describedby="field-cost-hint"
                  className="h-4 w-4 accent-[var(--accent)]"
                />
                {label}
              </label>
            ))}
          </div>
          <p id="field-cost-hint" className="text-xs opacity-60">
            {values.costMode === "free"
              ? "Гость добавит услугу без доплаты."
              : values.costMode === "paid"
                ? "Новая цена — для новых заявок; у созданных сумма не меняется."
                : "Выберите, бесплатная это услуга или платная."}
            <FieldProblem id="field-cost-problem" text={result.problems.cost} />
          </p>
          {values.costMode === "paid" && (
            <div className="grid gap-4 sm:grid-cols-2">
              <Field id="field-price" label="Цена, ₽" required hint="Целое число больше 0." problem={result.problems.price}>
                <input
                  id="field-price"
                  value={values.price}
                  maxLength={9}
                  inputMode="numeric"
                  onChange={(e) => set("price", e.target.value)}
                  aria-invalid={result.problems.price ? true : undefined}
                  aria-describedby="field-price-hint"
                  className={fieldClass}
                />
              </Field>
              <Field id="field-unit" label="Как считать">
                <select id="field-unit" value={values.unit} onChange={(e) => set("unit", e.target.value as ServiceUnit)} className={selectClass}>
                  {SERVICE_UNITS.map((value) => (
                    <option key={value} value={value}>
                      {UNIT_LABELS[value]}
                    </option>
                  ))}
                </select>
              </Field>
            </div>
          )}
        </fieldset>
      )}
    </Panel>
  );
}
