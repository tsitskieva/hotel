"use client";

import { useState } from "react";
import { dangerButton, fieldClass, secondaryButton } from "@/components/admin/rooms/roomAdmin";
import { useEditor } from "@/components/admin/services/editor/context";
import { Panel } from "@/components/admin/services/editor/FormBits";
import { Field, HAS_HISTORY_TEXT, IN_DEVELOPER_BLOCKS_TEXT } from "@/components/admin/services/serviceAdmin";
import { SERVICE_LIMITS } from "@/lib/serviceFields";

/** «Основное»: название, внутреннее описание и удаление */
export function BasicTab({ onDelete, deleting }: { onDelete: () => void; deleting: boolean }) {
  const { service, values, set, result, locked } = useEditor();
  const [confirm, setConfirm] = useState(false);

  return (
    <>
      <Panel>
        <Field
          id="field-name"
          label="Название"
          required
          hint="Так услугу видят гости в форме заявки и письмах, а вы — в заявках и бронированиях."
          problem={result.problems.name}
        >
          <input
            id="field-name"
            value={values.name}
            maxLength={SERVICE_LIMITS.name}
            onChange={(e) => set("name", e.target.value)}
            aria-invalid={result.problems.name ? true : undefined}
            aria-describedby="field-name-hint"
            className={fieldClass}
          />
        </Field>
        {result.historyNote && (
          <p role="note" className="max-w-3xl rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-900">
            Услуга уже есть в заявках. Прошлые заявки показывают её по текущему списку: новое название и способ расчёта будут видны и в них — в карточке
            заявки, на странице гостя и в следующих письмах. Сумма прошлых заявок не меняется.
          </p>
        )}
        <Field id="field-description" label="Короткое описание" hint="Видно только в админке.">
          <textarea
            id="field-description"
            rows={2}
            maxLength={SERVICE_LIMITS.description}
            value={values.description}
            onChange={(e) => set("description", e.target.value)}
            aria-describedby="field-description-hint"
            className={fieldClass}
          />
        </Field>
      </Panel>

      <section className="flex flex-col gap-2 rounded-2xl bg-card p-4 shadow-sm md:p-5" aria-label="Удаление">
        <h2 className="text-base font-semibold">Удаление</h2>
        {service.usedInBookings || service.inDeveloperBlocks ? (
          <div className="flex max-w-3xl flex-col gap-1.5 text-sm">
            <p>{service.usedInBookings ? HAS_HISTORY_TEXT : IN_DEVELOPER_BLOCKS_TEXT}</p>
            <p className="opacity-70">
              {service.isActive ? "Если услуга больше не нужна гостям, выключите «Предлагать гостям в форме заявки» на вкладке «В заявке» и сохраните." : "Услуга уже не предлагается гостям."}
            </p>
          </div>
        ) : confirm ? (
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-sm font-medium">Удалить услугу «{service.name}» насовсем? Вернуть её будет нельзя; несохранённые изменения пропадут.</p>
            <div className="flex gap-2">
              <button type="button" ref={(el) => el?.focus()} onClick={() => setConfirm(false)} disabled={locked} className={secondaryButton}>
                Нет
              </button>
              <button
                type="button"
                onClick={() => {
                  setConfirm(false);
                  onDelete();
                }}
                disabled={locked}
                className={dangerButton}
              >
                {deleting ? "Удаляем…" : "Да, удалить"}
              </button>
            </div>
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-3">
            <p className="max-w-2xl text-sm opacity-70">Услуги нет ни в одной заявке — её можно удалить. Чтобы лишь временно не предлагать, выключите «Предлагать гостям в форме заявки».</p>
            <button type="button" onClick={() => setConfirm(true)} disabled={locked} className={`${secondaryButton} text-red-700`}>
              Удалить услугу
            </button>
          </div>
        )}
      </section>
    </>
  );
}
