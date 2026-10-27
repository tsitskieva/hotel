"use client";

import { FieldProblem } from "@/components/ui/FieldProblem";
import { useFieldValidation } from "@/lib/useFieldValidation";
import Link from "next/link";
import { useEffect, useId, useRef, useState } from "react";
import {
  CategoryStateBadge,
  categoryState,
  fieldClass,
  primaryButton,
  secondaryButton,
  sendJson,
} from "@/components/admin/rooms/roomAdmin";
import { NETWORK_ERROR, useUnsavedGuard } from "@/components/admin/services/ui";
import { categoriesCount, inUseReason } from "@/lib/amenityCatalogView";
import type { AmenityUsage, CatalogAmenity } from "@/lib/db/amenities";
import {
  AMENITY_NAME_MAX,
  ROOM_AMENITY_GROUPS,
  isRoomAmenityGroup,
  roomAmenityGroupTitle,
  type RoomAmenityGroupKey,
} from "@/lib/roomAmenityGroups";

/** Отказ ручек справочника словами владельца */
export function amenityErrorText(data: Record<string, unknown>): string {
  switch (data.error) {
    case "name_taken": {
      const existing = data.existing as { name?: string; group?: string } | undefined;
      const group = existing?.group && isRoomAmenityGroup(existing.group) ? ` в группе «${roomAmenityGroupTitle(existing.group)}»` : "";
      return `Такое удобство уже есть: «${existing?.name ?? ""}»${group}. Выберите его в категориях — второе такое же не нужно.`;
    }
    case "in_use":
      return inUseReason(Array.isArray(data.categories) ? data.categories.length : 1);
    case "not_found":
      return "Удобство не найдено — возможно, его уже удалили. Список обновлён.";
    case "stale":
      return "Список удобств изменился в другой вкладке. Он обновлён — повторите действие.";
    case "invalid_input":
      return `Укажите название не длиннее ${AMENITY_NAME_MAX} символов.`;
    default:
      return "Не удалось сохранить. Ничего не изменилось — попробуйте ещё раз.";
  }
}

/** Категории, где выбрано удобство, — со ссылками в их редакторы; статус — только из существующих данных категории */
export function AmenityUsageList({ categories }: { categories: AmenityUsage[] }) {
  return (
    <ul className="flex flex-col gap-1">
      {categories.map((category) => (
        <li key={category.id} className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
          <Link href={`/admin/rooms/${category.id}`} className="underline underline-offset-2 hover:no-underline break-words">
            {category.name ?? "Без названия"}
          </Link>
          <CategoryStateBadge state={categoryState(category)} />
        </li>
      ))}
    </ul>
  );
}

export type AmenityDialogState =
  | { mode: "create"; group: RoomAmenityGroupKey }
  | { mode: "edit"; amenity: CatalogAmenity; focus: "name" | "group" };

export type AmenityDialogResult =
  | { kind: "created"; amenity: { id: number; name: string; group: RoomAmenityGroupKey } }
  | { kind: "updated"; amenity: { id: number; name: string; group: RoomAmenityGroupKey }; before: { name: string; group: RoomAmenityGroupKey } };

/**
 * Одно окно на создание и правку удобства: название и существующая группа. Нативный `<dialog>` в
 * модальном режиме, как «Новая услуга»: фон inert, фокус внутри, Escape / «×» / «Отмена» / затемнение
 * закрывают, при несохранённой правке — вопрос перед отбрасыванием. Пока идёт запись, закрыть и
 * отправить второй раз нельзя; отказ ввод не стирает. Запись делает окно (PATCH меняет только то, что
 * изменено), итог и обновление списка — у родителя.
 */
export function AmenityDialog({
  state,
  onClose,
  onDone,
  onStale,
}: {
  state: AmenityDialogState;
  onClose: () => void;
  onDone: (result: AmenityDialogResult) => void;
  /** Удобство исчезло или состав изменился — родителю нужно перечитать список */
  onStale: () => void;
}) {
  const edit = state.mode === "edit" ? state.amenity : null;
  const initialName = edit?.name ?? "";
  const initialGroup: RoomAmenityGroupKey = edit?.group ?? (state.mode === "create" ? state.group : ROOM_AMENITY_GROUPS[0]!.key);
  const ref = useRef<HTMLDialogElement>(null);
  const nameInput = useRef<HTMLInputElement>(null);
  const groupSelect = useRef<HTMLSelectElement>(null);
  const titleId = useId();
  const nameId = useId();
  const groupId = useId();
  const hintId = useId();
  const errorId = useId();
  const [name, setName] = useState(initialName);
  const [group, setGroup] = useState<RoomAmenityGroupKey>(initialGroup);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Отказ, относящийся к полю «Название» (пусто, повтор, неверная длина): красная рамка, текст — только скринридеру
  const [nameError, setNameError] = useState<string | null>(null);
  const validation = useFieldValidation();
  const emptyName = name.trim() ? undefined : "Укажите название удобства.";
  const sending = useRef(false);
  const used = edit?.categories.length ?? 0;
  const dirty = name.trim() !== initialName || group !== initialGroup;

  useUnsavedGuard(dirty && !busy);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    // Повторный запуск эффекта (StrictMode) застаёт окно открытым — открывать второй раз нельзя
    if (!dialog.open) dialog.showModal();
    // showModal ставит фокус на первую кнопку («×»): переводим на то, ради чего окно открыли
    (state.mode === "edit" && state.focus === "group" ? groupSelect.current : nameInput.current)?.focus();
    const root = document.documentElement;
    const previous = root.style.overflow;
    root.style.overflow = "hidden";
    return () => {
      root.style.overflow = previous;
    };
    // Окно открывается один раз на своё состояние
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function requestClose() {
    if (busy || sending.current) return;
    if (dirty && !window.confirm("Есть несохранённые изменения. Закрыть окно без сохранения?")) return;
    onClose();
  }

  /** Повтор названия и неверная длина относятся к полю; остальное — общий отказ записи */
  function reportFailure(data: Record<string, unknown>) {
    if (data.error === "name_taken" || data.error === "invalid_input") setNameError(amenityErrorText(data));
    else setError(amenityErrorText(data));
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (sending.current) return;
    const trimmed = name.trim();
    if (!validation.submit({ name: emptyName }, ["name"], () => nameId)) return;
    if (edit && !dirty) {
      onClose();
      return;
    }
    sending.current = true;
    setBusy(true);
    setError(null);
    setNameError(null);
    try {
      if (!edit) {
        const res = await sendJson("/api/admin/room-amenities", "POST", { name: trimmed, group });
        // null — сессия кончилась, браузер уходит на вход
        if (!res) return;
        const created = res.data.amenity as { id: number; name: string; group: RoomAmenityGroupKey } | undefined;
        if (res.status === 201 && created) {
          onDone({ kind: "created", amenity: created });
          return;
        }
        reportFailure(res.data);
        return;
      }
      const patch: { name?: string; group?: RoomAmenityGroupKey } = {};
      if (trimmed !== edit.name) patch.name = trimmed;
      if (group !== edit.group) patch.group = group;
      const res = await sendJson(`/api/admin/room-amenities/${edit.id}`, "PATCH", patch);
      if (!res) return;
      const updated = res.data.amenity as { id: number; name: string; group: RoomAmenityGroupKey } | undefined;
      if (res.status === 200 && updated) {
        onDone({ kind: "updated", amenity: updated, before: { name: edit.name, group: edit.group } });
        return;
      }
      if (res.data.error === "not_found") onStale();
      reportFailure(res.data);
    } catch {
      setError(NETWORK_ERROR);
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      // Escape: не закрываем сами — решает requestClose (занято / несохранённая правка)
      onCancel={(event) => {
        event.preventDefault();
        requestClose();
      }}
      // Нажатие на затемнение: у диалога нет внутренних отступов, поэтому цель — сам диалог
      onClick={(event) => event.target === ref.current && requestClose()}
      className="m-auto max-h-[calc(100dvh-2rem)] w-[min(28rem,calc(100vw-2rem))] overflow-y-auto rounded-2xl bg-background p-0 text-foreground shadow-2xl backdrop:bg-black/50"
    >
      <form onSubmit={submit} noValidate className="flex flex-col gap-3 p-5">
        <div className="flex items-start justify-between gap-3">
          <h2 id={titleId} className="text-lg font-semibold">
            {edit ? "Редактирование удобства" : "Новое удобство"}
          </h2>
          <button
            type="button"
            onClick={requestClose}
            disabled={busy}
            aria-label="Закрыть"
            className="-mr-2 -mt-1 inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-2xl leading-none transition hover:bg-accent-soft disabled:opacity-40"
          >
            <span aria-hidden>×</span>
          </button>
        </div>

        <div className="flex flex-col gap-1.5">
          <label htmlFor={nameId} className="text-sm font-medium">
            Название
          </label>
          <input
            id={nameId}
            ref={nameInput}
            value={name}
            maxLength={AMENITY_NAME_MAX}
            readOnly={busy}
            onChange={(event) => {
              setName(event.target.value);
              setError(null);
              setNameError(null);
            }}
            onBlur={() => validation.touch("name")}
            aria-invalid={nameError ? true : validation.invalid("name", emptyName)}
            aria-describedby={`${hintId} ${nameId}-problem`}
            className={fieldClass}
          />
          <FieldProblem id={`${nameId}-problem`} text={nameError ?? (validation.checked("name") ? emptyName : undefined)} />
        </div>
        <div className="flex flex-col gap-1.5">
          <label htmlFor={groupId} className="text-sm font-medium">
            Группа
          </label>
          <select
            id={groupId}
            ref={groupSelect}
            value={group}
            disabled={busy}
            onChange={(event) => {
              setGroup(event.target.value as RoomAmenityGroupKey);
              setError(null);
            }}
            className={`${fieldClass} admin-select`}
          >
            {ROOM_AMENITY_GROUPS.map((item) => (
              <option key={item.key} value={item.key}>
                {item.title}
              </option>
            ))}
          </select>
        </div>
        <p id={hintId} className="text-xs opacity-70">
          {edit
            ? "Изменения названия и группы действуют во всех категориях, где выбрано удобство."
            : "Удобство встанет в конец выбранной группы. Выбрать его в категориях можно на вкладке «Категории»."}
          {edit && group !== edit.group && " В новой группе оно встанет последним."}
        </p>
        {error && (
          <p id={errorId} role="alert" className="text-sm text-red-700">
            {error}
          </p>
        )}

        {edit && (
          <div className="flex flex-col gap-1.5 border-t border-black/5 pt-3">
            <p className="text-sm font-medium">{used === 0 ? "Не используется" : `Используется: ${categoriesCount(used)}`}</p>
            {used > 0 && <AmenityUsageList categories={edit.categories} />}
          </div>
        )}

        <div className="flex flex-wrap justify-end gap-2 pt-1">
          <button type="button" onClick={requestClose} disabled={busy} className={secondaryButton}>
            Отмена
          </button>
          <button type="submit" disabled={busy} className={primaryButton}>
            {busy ? (edit ? "Сохраняем…" : "Добавляем…") : edit ? "Сохранить" : "Добавить"}
          </button>
        </div>
      </form>
    </dialog>
  );
}
