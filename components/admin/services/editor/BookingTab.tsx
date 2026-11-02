"use client";

import { fieldClass } from "@/components/admin/rooms/roomAdmin";
import { useEditor } from "@/components/admin/services/editor/context";
import { Panel, selectClass, Toggle } from "@/components/admin/services/editor/FormBits";
import { Field, FieldError } from "@/components/admin/services/serviceAdmin";
import { FALLBACK_FORM_CATEGORY } from "@/lib/bookingFormSettings";
import type { ServiceCategoryKey } from "@/lib/serviceCategories";
import { BOOKING_SCOPE_LABELS, BOOKING_SCOPES, bookingScopeSelectable, effectiveBookingScope, serviceCategoryTab, SERVICE_UNITS, UNIT_LABELS } from "@/lib/serviceFields";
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
                className={`inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-xl border px-4 text-sm transition has-[:checked]:border-accent has-[:checked]:bg-accent-soft/50 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-accent ${result.problems.cost ? "border-[var(--field-invalid)]" : "border-black/10"}`}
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
          <div id="field-cost-hint">
            <p className="text-xs opacity-60">
              {values.costMode === "free"
                ? "Гость добавит услугу без доплаты."
                : values.costMode === "paid"
                  ? "Новая цена — для новых заявок; у созданных сумма не меняется."
                  : !result.problems.cost && "Выберите, бесплатная это услуга или платная."}
            </p>
            <FieldError id="field-cost-problem" text={result.problems.cost} />
          </div>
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
      <BookingScopeField />
      <FormCategoryField />
    </Panel>
  );
}

/** «На номер / на всю заявку». У услуги «с человека» выбора нет: сервер считает её по гостям номера */
function BookingScopeField() {
  const { service, values, set } = useEditor();
  // Единицу предлагаемой платной услуги задаёт поле выше; в остальных случаях она не меняется (lib/serviceEditorDraft.ts)
  const unit = values.isActive && values.costMode === "paid" ? values.unit : service.unit;
  const scope = effectiveBookingScope(unit, values.bookingScope);

  if (!bookingScopeSelectable(unit)) {
    return (
      <div>
        <p className="mb-1.5 text-sm font-medium">Услуга в заявке из нескольких номеров</p>
        <p className="text-sm">На номер — считается с человека</p>
      </div>
    );
  }
  return (
    <fieldset className="flex min-w-0 flex-col gap-2" aria-describedby="field-booking-scope-hint">
      <legend className="mb-1 text-sm font-medium">Услуга в заявке из нескольких номеров</legend>
      <div className="flex flex-wrap gap-2">
        {BOOKING_SCOPES.map((value) => (
          <label
            key={value}
            className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-xl border border-black/10 px-4 text-sm transition has-[:checked]:border-accent has-[:checked]:bg-accent-soft/50 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-accent"
          >
            <input
              type="radio"
              name="field-booking-scope"
              value={value}
              checked={scope === value}
              onChange={() => set("bookingScope", value)}
              className="h-4 w-4 accent-[var(--accent)]"
            />
            {BOOKING_SCOPE_LABELS[value]}
          </label>
        ))}
      </div>
      <p id="field-booking-scope-hint" className="text-xs opacity-60">
        На номер — кроватка, ранний заезд; на всю заявку — трансфер, парковка
      </p>
    </fieldset>
  );
}

/**
 * Категория — одно поле услуги. У показанной обычной она определяет место на странице «Услуги», поэтому выбирается на
 * вкладке «На сайте»; здесь только показывается. У остальных влияет лишь на группу в форме заявки и выбирается здесь.
 */
function FormCategoryField() {
  const { values, set, categories, goToField } = useEditor();
  const fallback = categories.find((category) => category.key === FALLBACK_FORM_CATEGORY)?.name;
  const onSite = serviceCategoryTab({ visible: values.visible, representation: values.representation }) === "site";

  if (onSite) {
    return (
      <div>
        <p className="mb-1.5 text-sm font-medium">Категория</p>
        <p className="text-sm">{categories.find((category) => category.key === values.category)?.name ?? "Не выбрана"}</p>
        <p className="mt-1 text-xs opacity-60">
          Категория из вкладки „На сайте“.{" "}
          <button type="button" onClick={() => goToField({ tab: "site", anchor: "field-category" })} className="underline underline-offset-2 hover:no-underline">
            Перейти
          </button>
        </p>
      </div>
    );
  }
  return (
    <Field
      id="field-form-category"
      label="Категория"
      hint={
        values.representation === "ordinary"
          ? "Определяет группу в форме заявки. Когда обычную услугу покажут на сайте, она встанет в эту категорию."
          : "Определяет группу в форме заявки, на странице „Услуги“ не влияет. При смене типа услуги категория сохраняется."
      }
    >
      <select
        id="field-form-category"
        value={values.category}
        onChange={(event) => set("category", event.target.value as ServiceCategoryKey | "")}
        aria-describedby="field-form-category-hint"
        className={`${selectClass} sm:max-w-sm`}
      >
        <option value="">Не выбрана{fallback ? ` — группа «${fallback}»` : ""}</option>
        {categories.map((category) => (
          <option key={category.key} value={category.key}>
            {category.name}
          </option>
        ))}
      </select>
    </Field>
  );
}
