"use client";

import { useId, useRef, type FormEvent } from "react";
import { fieldClass, sendJson } from "@/components/admin/rooms/roomAdmin";
import { NoticeLine, smallButton, useDiscreteAction, useServerDraft } from "@/components/admin/services/ui";
import { serviceCategoryIcons } from "@/components/services/ServiceIcons";
import { BOOKING_FORM_MODES, BOOKING_FORM_MODE_LABELS, BOOKING_ROOMS_LIMIT, formCategoryOf, type BookingFormMode, type BookingFormSettings } from "@/lib/bookingFormSettings";
import type { ServiceCategoryKey } from "@/lib/serviceCategories";
import type { ServiceOverview } from "@/lib/servicesAdminView";
import type { ServiceCategoryIcon } from "@/types";

const SETTINGS_URL = "/api/admin/services/booking-form-settings";

const settingsError = () => "Настройка не сохранена. Обновите страницу и попробуйте ещё раз.";

export interface BookingFormCategory {
  key: ServiceCategoryKey;
  name: string;
  icon: ServiceCategoryIcon;
}

/**
 * Настройки формы заявки: предел номеров, режим показа услуг, какие категории показывать. Набор категорий и иконки —
 * из справочника страницы «Услуги» (данные, не перечень здесь). Каждая настройка сохраняется сама по себе. Переключатели
 * на время сохранения не отключаются: фокус клавиатуры ушёл бы в начало страницы, повторное нажатие отсекает `run`.
 */
export function BookingFormSettingsPanel({
  settings,
  categories,
  offered,
}: {
  settings: BookingFormSettings;
  categories: BookingFormCategory[];
  offered: Pick<ServiceOverview, "category">[];
}) {
  const { busy, notice, run } = useDiscreteAction();
  const { draft: maxRooms, setDraft: setMaxRooms } = useServerDraft(String(settings.maxRooms));
  const limitId = useId();
  const limitInput = useRef<HTMLInputElement>(null);
  const number = Number(maxRooms);
  const limitValid = maxRooms !== "" && Number.isInteger(number) && number >= BOOKING_ROOMS_LIMIT.min && number <= BOOKING_ROOMS_LIMIT.max;
  const hidden = new Set(settings.hiddenCategories);
  const nothingVisible = offered.length > 0 && offered.every((service) => hidden.has(formCategoryOf(service)));

  function saveLimit(event: FormEvent) {
    event.preventDefault();
    if (!limitValid) return;
    void run({
      send: () => sendJson(SETTINGS_URL, "POST", { maxRooms: number }),
      ok: `Предел сохранён: номеров в заявке — не больше ${number}.`,
      error: settingsError,
      // Кнопка после сохранения неактивна: фокус возвращается в поле, а не в начало страницы
      after: () => limitInput.current?.focus(),
    });
  }

  function saveMode(mode: BookingFormMode) {
    void run({
      send: () => sendJson(SETTINGS_URL, "POST", { mode }),
      ok: `Режим сохранён: ${BOOKING_FORM_MODE_LABELS[mode].toLowerCase()}.`,
      error: settingsError,
    });
  }

  function saveCategory(category: BookingFormCategory, shown: boolean) {
    void run({
      send: () => sendJson(SETTINGS_URL, "POST", { category: category.key, shown }),
      ok: shown ? `Категория «${category.name}» показана в форме.` : `Категория «${category.name}» скрыта в форме.`,
      error: settingsError,
    });
  }

  return (
    <section aria-label="Настройки формы заявки" className="flex flex-col gap-5 rounded-2xl bg-card p-4 shadow-sm md:p-5">
      <form onSubmit={saveLimit} className="flex flex-col gap-1.5">
        <label htmlFor={limitId} className="text-sm font-medium">
          Номеров в одной заявке
        </label>
        <div className="flex flex-wrap items-center gap-2">
          <div className="w-24">
            <input
              ref={limitInput}
              id={limitId}
              type="number"
              inputMode="numeric"
              min={BOOKING_ROOMS_LIMIT.min}
              max={BOOKING_ROOMS_LIMIT.max}
              required
              value={maxRooms}
              onChange={(event) => setMaxRooms(event.target.value)}
              aria-describedby={`${limitId}-hint`}
              aria-invalid={limitValid ? undefined : true}
              className={fieldClass}
            />
          </div>
          <button type="submit" disabled={busy || !limitValid || number === settings.maxRooms} className={smallButton}>
            Сохранить
          </button>
        </div>
        <p id={`${limitId}-hint`} className="text-xs opacity-60">
          От {BOOKING_ROOMS_LIMIT.min} до {BOOKING_ROOMS_LIMIT.max}. Предел действует для заявки с сайта, в админке номера добавляются без него.
        </p>
      </form>

      <fieldset className="flex min-w-0 flex-col gap-2">
        <legend className="mb-1 text-sm font-medium">Как показывать услуги</legend>
        <div className="flex flex-wrap gap-2">
          {BOOKING_FORM_MODES.map((mode) => (
            <label
              key={mode}
              className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-xl border border-black/10 px-4 text-sm transition has-[:checked]:border-accent has-[:checked]:bg-accent-soft/50 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-accent"
            >
              <input
                type="radio"
                name="booking-form-mode"
                checked={settings.mode === mode}
                onChange={() => saveMode(mode)}
                className="h-4 w-4 accent-[var(--accent)]"
              />
              {BOOKING_FORM_MODE_LABELS[mode]}
            </label>
          ))}
        </div>
        <p className="text-xs opacity-60">Режим вступит в силу вместе с новым видом шага «Услуги и контакты». Скрытие категорий и предел номеров действуют сразу.</p>
      </fieldset>

      <fieldset className="flex min-w-0 flex-col gap-2">
        <legend className="mb-1 text-sm font-medium">Какие категории показывать в форме</legend>
        <ul className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,15rem),1fr))] gap-2">
          {categories.map((category) => {
            const Icon = serviceCategoryIcons[category.icon];
            const count = offered.filter((service) => formCategoryOf(service) === category.key).length;
            return (
              <li key={category.key}>
                <label className="flex min-h-11 cursor-pointer items-center gap-3 rounded-xl border border-black/10 px-3 py-2 text-sm transition has-[:checked]:border-accent has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-accent">
                  <input
                    type="checkbox"
                    checked={!hidden.has(category.key)}
                    onChange={(event) => saveCategory(category, event.target.checked)}
                    className="h-4 w-4 shrink-0 accent-[var(--accent)]"
                  />
                  <Icon aria-hidden className="h-5 w-5 shrink-0 opacity-70" />
                  <span className="min-w-0 flex-1 break-words">{category.name}</span>
                  <span className="shrink-0 text-xs opacity-60">Услуг: {count}</span>
                </label>
              </li>
            );
          })}
        </ul>
        {nothingVisible && <p className="rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-900">Все услуги формы в скрытых категориях: гость не увидит ни одной услуги.</p>}
      </fieldset>
      <NoticeLine notice={notice} />
    </section>
  );
}
