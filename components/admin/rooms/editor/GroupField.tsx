"use client";

import { useState } from "react";
import { fieldClass, secondaryButton } from "@/components/admin/rooms/roomAdmin";
import { Field } from "@/components/admin/rooms/editor/FormBits";
import { useRoomEditor } from "@/components/admin/rooms/editor/context";
import { ROOM_FIELD_LABELS } from "@/lib/roomCategoryFields";
import { similarGroup } from "@/lib/roomEditorDraft";

const NEW_GROUP = "__new__";

/**
 * Группа каталога: выбор из названий, которые уже носят категории, «Без группы» или «Новая группа…».
 * Группа — просто текст категории (отдельной сущности нет): она существует, пока её носит хоть одна
 * категория, а гость видит её в фильтре «Категория» на /rooms, где названия сравниваются точно. Поэтому
 * старые значения не объединяются сами; при похожем новом названии редактор предлагает выбрать существующее.
 */
export function GroupField() {
  const { draft, evaluation, setValue, groups } = useRoomEditor();
  const value = draft.values.catalogGroup;
  const trimmed = value.trim();
  // Пока в поле что-то есть, режим определяет значение; пустое поле — выбор владельца
  const [creating, setCreating] = useState(false);
  const isNew = trimmed !== "" ? !groups.includes(trimmed) : creating;
  const similar = isNew ? similarGroup(value, groups) : null;
  const problem = evaluation.problems.catalogGroup;

  return (
    <Field
      id="field-catalogGroup"
      label={ROOM_FIELD_LABELS.catalogGroup}
      hint="Используется в фильтре «Категория» на странице номеров. Без группы категория видна в общем каталоге, но не появляется, когда в фильтре выбрана конкретная категория."
      problem={problem}
    >
      <select
        id="field-catalogGroup"
        value={isNew ? NEW_GROUP : trimmed}
        onChange={(event) => {
          if (event.target.value === NEW_GROUP) {
            setCreating(true);
            setValue("catalogGroup", "");
            return;
          }
          setCreating(false);
          setValue("catalogGroup", event.target.value);
        }}
        aria-describedby="field-catalogGroup-hint"
        className={`${fieldClass} admin-select`}
      >
        <option value="">Без группы</option>
        {groups.map((group) => (
          <option key={group} value={group}>
            {group}
          </option>
        ))}
        <option value={NEW_GROUP}>Новая группа…</option>
      </select>
      {isNew && (
        <div className="flex flex-col gap-1.5">
          <label htmlFor="field-catalogGroup-new" className="sr-only">
            Название новой группы
          </label>
          <input
            id="field-catalogGroup-new"
            value={value}
            maxLength={40}
            placeholder="Например: Люксы"
            onChange={(event) => setValue("catalogGroup", event.target.value)}
            onBlur={() => value.trim() === "" && setCreating(false)}
            // Enter в этом поле не отправляет форму категории
            onKeyDown={(event) => event.key === "Enter" && event.preventDefault()}
            className={fieldClass}
          />
          {similar && (
            <p role="status" className="flex flex-wrap items-center gap-2 text-sm text-amber-900">
              Уже есть группа «{similar}» — гость увидит их как два разных варианта фильтра.
              <button
                type="button"
                onClick={() => {
                  setCreating(false);
                  setValue("catalogGroup", similar);
                }}
                className={`${secondaryButton} py-1`}
              >
                Выбрать «{similar}»
              </button>
            </p>
          )}
        </div>
      )}
    </Field>
  );
}
