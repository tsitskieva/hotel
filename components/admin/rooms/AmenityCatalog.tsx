"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import {
  CategoryStateBadge,
  categoryState,
  dangerButton,
  fieldClass,
  primaryButton,
  secondaryButton,
  sendJson,
} from "@/components/admin/rooms/roomAdmin";
import type { AmenityUsage, CatalogAmenity } from "@/lib/db/amenities";
import {
  AMENITY_NAME_MAX,
  ROOM_AMENITY_GROUPS,
  isRoomAmenityGroup,
  roomAmenityGroupTitle,
  type RoomAmenityGroupKey,
} from "@/lib/roomAmenityGroups";

/** Отказ ручек каталога словами владельца */
function amenityErrorText(data: Record<string, unknown>): string {
  switch (data.error) {
    case "name_taken": {
      const existing = data.existing as { name?: string; group?: string } | undefined;
      const group = existing?.group && isRoomAmenityGroup(existing.group) ? ` в группе «${roomAmenityGroupTitle(existing.group)}»` : "";
      return `Такое удобство уже есть: «${existing?.name ?? ""}»${group}. Выберите его в категориях — второе такое же не нужно.`;
    }
    case "in_use":
      return "Удобство выбрано в категориях ниже. Сначала снимите его там — затем удалите из каталога.";
    case "not_found":
      return "Удобство не найдено — возможно, его уже удалили. Обновите страницу.";
    case "stale":
      return "Список удобств изменился — обновите страницу и повторите.";
    case "invalid_input":
      return `Укажите название не длиннее ${AMENITY_NAME_MAX} символов.`;
    default:
      return "Не удалось сохранить. Попробуйте ещё раз.";
  }
}

function usageWord(n: number): string {
  const tail = n % 100;
  if (tail >= 11 && tail <= 14) return "категориях";
  return n % 10 === 1 ? "категории" : "категориях";
}

/**
 * Каталог удобств номеров (задача 20, этап 7): удобство заводится один раз и выбирается в
 * категориях на их страницах. Название и группа — общие для всех категорий. Порядок — внутри
 * группы; группы идут в фиксированном порядке. Это порядок каталога и порядок по умолчанию: у
 * категории, где выбор удобств сохранён редактором, свой порядок (карточка номера). Удалить можно только
 * невыбранное удобство.
 */
export function AmenityCatalog({ amenities }: { amenities: CatalogAmenity[] }) {
  return (
    <div className="flex flex-col gap-8">
      <NewAmenity />
      {ROOM_AMENITY_GROUPS.map(({ key, title }) => (
        <GroupSection key={key} group={key} title={title} items={amenities.filter((a) => a.group === key)} />
      ))}
    </div>
  );
}

function GroupSelect({ id, value, onChange, disabled }: { id: string; value: RoomAmenityGroupKey; onChange: (group: RoomAmenityGroupKey) => void; disabled?: boolean }) {
  return (
    <select
      id={id}
      value={value}
      disabled={disabled}
      onChange={(e) => onChange(e.target.value as RoomAmenityGroupKey)}
      className={fieldClass}
    >
      {ROOM_AMENITY_GROUPS.map((group) => (
        <option key={group.key} value={group.key}>
          {group.title}
        </option>
      ))}
    </select>
  );
}

function NewAmenity() {
  const router = useRouter();
  const [name, setName] = useState("");
  const [group, setGroup] = useState<RoomAmenityGroupKey>(ROOM_AMENITY_GROUPS[0]!.key);
  const [busy, setBusy] = useState(false);
  const [refreshing, startRefresh] = useTransition();
  const [message, setMessage] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const locked = busy || refreshing;

  async function create(event: React.FormEvent) {
    event.preventDefault();
    if (!name.trim()) {
      setMessage({ kind: "error", text: "Укажите название удобства." });
      return;
    }
    setBusy(true);
    setMessage(null);
    try {
      const res = await sendJson("/api/admin/room-amenities", "POST", { name: name.trim(), group });
      if (!res) return;
      if (res.status !== 201) {
        setMessage({ kind: "error", text: amenityErrorText(res.data) });
        return;
      }
      setMessage({ kind: "ok", text: `«${name.trim()}» добавлено в группу «${roomAmenityGroupTitle(group)}». Выберите его в нужных категориях.` });
      setName("");
      startRefresh(() => router.refresh());
    } catch {
      setMessage({ kind: "error", text: "Нет связи с сервером. Попробуйте ещё раз." });
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={create} className="bg-card rounded-2xl shadow-sm p-5 md:p-6 flex flex-col gap-3" noValidate>
      <h2 className="text-lg font-semibold">Новое удобство</h2>
      <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,14rem)_auto] sm:items-end">
        <div className="flex flex-col gap-1.5 min-w-0">
          <label htmlFor="new-amenity-name" className="text-sm font-medium">
            Название
          </label>
          <input
            id="new-amenity-name"
            value={name}
            maxLength={AMENITY_NAME_MAX}
            disabled={locked}
            onChange={(e) => {
              setName(e.target.value);
              setMessage(null);
            }}
            aria-invalid={message?.kind === "error" ? true : undefined}
            aria-describedby="new-amenity-message"
            className={fieldClass}
          />
        </div>
        <div className="flex flex-col gap-1.5 min-w-0">
          <label htmlFor="new-amenity-group" className="text-sm font-medium">
            Группа
          </label>
          <GroupSelect id="new-amenity-group" value={group} onChange={setGroup} disabled={locked} />
        </div>
        <button type="submit" disabled={locked} className={primaryButton}>
          {busy ? "Добавляем…" : "Добавить"}
        </button>
      </div>
      <div id="new-amenity-message" aria-live="polite">
        {message && <p className={message.kind === "error" ? "text-sm text-red-700" : "text-sm opacity-70"}>{message.text}</p>}
      </div>
    </form>
  );
}

function GroupSection({ group, title, items }: { group: RoomAmenityGroupKey; title: string; items: CatalogAmenity[] }) {
  const router = useRouter();
  const [order, setOrder] = useState(items);
  const [synced, setSynced] = useState(items);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [announce, setAnnounce] = useState("");
  const headingId = `amenity-group-${group}`;

  // Сервер прислал новый список (после router.refresh) — показываем его
  if (synced !== items) {
    setSynced(items);
    setOrder(items);
  }

  async function move(index: number, delta: -1 | 1) {
    const target = index + delta;
    if (target < 0 || target >= order.length) return;
    const previous = order;
    const next = [...order];
    [next[index], next[target]] = [next[target]!, next[index]!];
    setOrder(next);
    setBusy(true);
    setError(null);
    try {
      const res = await sendJson("/api/admin/room-amenities/order", "PUT", { group, ids: next.map((item) => item.id) });
      if (!res) return;
      if (res.status !== 200) {
        setOrder(previous);
        setError(amenityErrorText(res.data));
        return;
      }
      setAnnounce(`«${next[target]!.name}» — ${target + 1}-е из ${next.length}`);
      router.refresh();
    } catch {
      setOrder(previous);
      setError("Нет связи с сервером. Попробуйте ещё раз.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="flex flex-col gap-3" aria-labelledby={headingId}>
      <h2 id={headingId} className="text-xl font-semibold">
        {title} <span className="text-base font-normal opacity-50">· {order.length}</span>
      </h2>
      {order.length === 0 ? (
        <p className="bg-card rounded-2xl shadow-sm px-5 py-4 text-sm opacity-60">В этой группе пока нет удобств.</p>
      ) : (
        <ol className="bg-card rounded-2xl shadow-sm divide-y divide-black/5">
          {order.map((item, index) => (
            <AmenityRow
              key={item.id}
              amenity={item}
              position={index}
              last={index === order.length - 1}
              moving={busy}
              onMove={(delta) => move(index, delta)}
            />
          ))}
        </ol>
      )}
      <p aria-live="polite" className="sr-only">
        {announce}
      </p>
      {error && (
        <p role="alert" className="text-sm text-red-600">
          {error}
        </p>
      )}
    </section>
  );
}

function AmenityRow({
  amenity,
  position,
  last,
  moving,
  onMove,
}: {
  amenity: CatalogAmenity;
  position: number;
  last: boolean;
  moving: boolean;
  onMove: (delta: -1 | 1) => void;
}) {
  const router = useRouter();
  const [mode, setMode] = useState<"view" | "edit" | "delete">("view");
  const [name, setName] = useState(amenity.name);
  const [group, setGroup] = useState<RoomAmenityGroupKey>(amenity.group);
  const [busy, setBusy] = useState(false);
  const [refreshing, startRefresh] = useTransition();
  const [error, setError] = useState<{ text: string; categories?: AmenityUsage[] } | null>(null);
  const locked = busy || refreshing || moving;
  const used = amenity.categories.length;
  const fieldId = `amenity-${amenity.id}`;

  function cancel() {
    setMode("view");
    setName(amenity.name);
    setGroup(amenity.group);
    setError(null);
  }

  async function save(event: React.FormEvent) {
    event.preventDefault();
    const patch: { name?: string; group?: RoomAmenityGroupKey } = {};
    if (name.trim() !== amenity.name) patch.name = name.trim();
    if (group !== amenity.group) patch.group = group;
    if (!name.trim()) {
      setError({ text: "Укажите название удобства." });
      return;
    }
    if (Object.keys(patch).length === 0) {
      cancel();
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await sendJson(`/api/admin/room-amenities/${amenity.id}`, "PATCH", patch);
      if (!res) return;
      if (res.status !== 200) {
        setError({ text: amenityErrorText(res.data) });
        return;
      }
      setMode("view");
      startRefresh(() => router.refresh());
    } catch {
      setError({ text: "Нет связи с сервером. Попробуйте ещё раз." });
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    setBusy(true);
    setError(null);
    try {
      const res = await sendJson(`/api/admin/room-amenities/${amenity.id}`, "DELETE");
      if (!res) return;
      if (res.status !== 200) {
        setError({
          text: amenityErrorText(res.data),
          categories: Array.isArray(res.data.categories) ? (res.data.categories as AmenityUsage[]) : undefined,
        });
        setMode("view");
        return;
      }
      startRefresh(() => router.refresh());
    } catch {
      setError({ text: "Нет связи с сервером. Попробуйте ещё раз." });
    } finally {
      setBusy(false);
    }
  }

  if (mode === "edit") {
    return (
      <li className="px-4 py-4 md:px-5">
        <form onSubmit={save} className="flex flex-col gap-3" noValidate>
          <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,14rem)]">
            <div className="flex flex-col gap-1.5 min-w-0">
              <label htmlFor={`${fieldId}-name`} className="text-sm font-medium">
                Название
              </label>
              <input
                id={`${fieldId}-name`}
                ref={(el) => el?.focus()}
                value={name}
                maxLength={AMENITY_NAME_MAX}
                disabled={locked}
                onChange={(e) => {
                  setName(e.target.value);
                  setError(null);
                }}
                aria-invalid={error ? true : undefined}
                aria-describedby={`${fieldId}-hint`}
                className={fieldClass}
              />
            </div>
            <div className="flex flex-col gap-1.5 min-w-0">
              <label htmlFor={`${fieldId}-group`} className="text-sm font-medium">
                Группа
              </label>
              <GroupSelect id={`${fieldId}-group`} value={group} onChange={setGroup} disabled={locked} />
            </div>
          </div>
          <p id={`${fieldId}-hint`} className="text-xs opacity-60">
            {used > 0
              ? `Изменение сразу увидят все категории, где удобство выбрано (${used}).`
              : "Удобство пока не выбрано ни в одной категории."}
            {group !== amenity.group && " В другой группе оно встанет последним."}
          </p>
          {error && (
            <p role="alert" className="text-sm text-red-700">
              {error.text}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <button type="submit" disabled={locked} className={primaryButton}>
              {busy ? "Сохраняем…" : "Сохранить"}
            </button>
            <button type="button" onClick={cancel} disabled={locked} className={secondaryButton}>
              Отмена
            </button>
          </div>
        </form>
      </li>
    );
  }

  return (
    <li className="px-4 py-3 md:px-5 flex flex-col gap-2">
      <div className="flex flex-wrap items-start gap-x-3 gap-y-2">
        <span className="w-6 shrink-0 pt-0.5 text-sm tabular-nums opacity-50">{position + 1}</span>
        <div className="min-w-0 flex-1 basis-48">
          <p className="font-medium break-words">{amenity.name}</p>
          {used === 0 ? (
            <p className="mt-0.5 text-xs opacity-60">Не выбрано ни в одной категории</p>
          ) : (
            <details className="mt-0.5 text-xs">
              <summary className="cursor-pointer opacity-60 hover:opacity-100 w-fit">
                Выбрано в {used} {usageWord(used)}
              </summary>
              <UsageList categories={amenity.categories} />
            </details>
          )}
        </div>
        {/* На узком экране кнопки — отдельной строкой во всю ширину и переносятся: в строку с названием не помещаются */}
        <div className="flex w-full flex-wrap gap-1 sm:w-auto sm:shrink-0">
          <button
            type="button"
            onClick={() => onMove(-1)}
            disabled={locked || position === 0}
            aria-label={`Поднять «${amenity.name}» выше`}
            className={`${secondaryButton} px-3`}
          >
            ↑
          </button>
          <button
            type="button"
            onClick={() => onMove(1)}
            disabled={locked || last}
            aria-label={`Опустить «${amenity.name}» ниже`}
            className={`${secondaryButton} px-3`}
          >
            ↓
          </button>
          <button
            type="button"
            onClick={() => {
              setName(amenity.name);
              setGroup(amenity.group);
              setMode("edit");
              setError(null);
            }}
            disabled={locked}
            aria-label={`Изменить «${amenity.name}»`}
            className={secondaryButton}
          >
            Изменить
          </button>
          <button
            type="button"
            onClick={() => {
              // Выбранное удалить нельзя — объясняем сразу; сервер проверит то же самое
              if (used > 0) setError({ text: amenityErrorText({ error: "in_use" }), categories: amenity.categories });
              else setMode("delete");
            }}
            disabled={locked}
            aria-label={`Удалить «${amenity.name}»`}
            className={`${secondaryButton} text-red-700`}
          >
            Удалить
          </button>
        </div>
      </div>
      {mode === "delete" && (
        <div className="ml-9 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-sm font-medium">Удалить «{amenity.name}» из каталога?</p>
          <div className="flex gap-2">
            <button type="button" ref={(el) => el?.focus()} onClick={() => setMode("view")} disabled={locked} className={secondaryButton}>
              Нет
            </button>
            <button type="button" onClick={remove} disabled={locked} className={dangerButton}>
              {busy ? "Удаляем…" : "Да, удалить"}
            </button>
          </div>
        </div>
      )}
      {error && (
        <div role="alert" className="ml-9 text-sm text-red-700">
          <p>{error.text}</p>
          {error.categories && <UsageList categories={error.categories} />}
        </div>
      )}
    </li>
  );
}

/** Категории, где выбрано удобство, — со ссылками на их страницы */
function UsageList({ categories }: { categories: AmenityUsage[] }) {
  return (
    <ul className="mt-1.5 flex flex-col gap-1">
      {categories.map((category) => (
        <li key={category.id} className="flex flex-wrap items-center gap-2 text-sm text-foreground">
          <Link href={`/admin/rooms/${category.id}`} className="underline underline-offset-2 hover:no-underline break-words">
            {category.name ?? "Без названия"}
          </Link>
          <CategoryStateBadge state={categoryState(category)} />
        </li>
      ))}
    </ul>
  );
}
