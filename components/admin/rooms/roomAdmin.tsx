"use client";

import Link from "next/link";
import { StatusBadge } from "@/components/admin/StatusBadge";
import { stayLabel } from "@/components/admin/bookings/bookingFormat";
import { formatNightLabel, guestsWord, roomsWord } from "@/components/booking/formatting";
import { ROOM_FIELD_LABELS, ROOM_MEDIA_MAX, type RoomCategoryFieldKey } from "@/lib/roomCategoryFields";
import type { BookingStatus } from "@/types";

/** Общее для списка категорий и редактора (задача 20, этап 6) */

export const fieldClass =
  "w-full rounded-xl border border-black/10 bg-background px-3 py-2.5 text-sm outline-none focus:border-accent aria-[invalid=true]:border-red-600 disabled:opacity-60 disabled:cursor-wait";
export const primaryButton =
  "rounded-xl bg-accent text-white px-5 py-2.5 text-sm font-medium hover:brightness-110 transition disabled:opacity-50";
export const secondaryButton =
  "rounded-xl border border-black/10 px-4 py-2 text-sm hover:bg-accent-soft/60 transition disabled:opacity-50 disabled:hover:bg-transparent";
export const dangerButton =
  "rounded-xl bg-red-700 text-white px-4 py-2 text-sm font-medium hover:brightness-110 transition disabled:opacity-60";

/** Состояние категории для владельца: черновик, в продаже, снята с продажи */
export type CategoryState = "draft" | "on_sale" | "off_sale";

export function categoryState(category: { status: "draft" | "published"; isActive: boolean }): CategoryState {
  if (category.status === "draft") return "draft";
  return category.isActive ? "on_sale" : "off_sale";
}

const STATE_LABELS: Record<CategoryState, string> = {
  draft: "Черновик",
  on_sale: "В продаже",
  off_sale: "Снята с продажи",
};

const STATE_STYLES: Record<CategoryState, string> = {
  draft: "bg-amber-100 text-amber-800",
  on_sale: "bg-green-100 text-green-800",
  off_sale: "bg-black/5 text-black/60",
};

export function CategoryStateBadge({ state }: { state: CategoryState }) {
  return (
    <span className={`inline-block whitespace-nowrap rounded-full px-3 py-1 text-xs font-medium ${STATE_STYLES[state]}`}>
      {STATE_LABELS[state]}
    </span>
  );
}

/** Ответ ручки: статус и тело. 401 уводит на вход — сессия кончилась */
export async function sendJson(
  url: string,
  method: "POST" | "PATCH" | "PUT" | "DELETE",
  body?: unknown
): Promise<{ status: number; data: Record<string, unknown> } | null> {
  const res = await fetch(url, {
    method,
    headers: body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (res.status === 401) {
    window.location.assign("/admin/login");
    return null;
  }
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  return { status: res.status, data };
}

/** Запись, мешающая правке: из ответа ручки (lib/db/rooms.ts, ConflictRecord) */
export interface ConflictRecord {
  id: number;
  requestId: number;
  guestName: string;
  checkIn: string;
  checkOut: string;
  guests: number;
  status: BookingStatus;
}

/**
 * Почему категорию нельзя удалить. Отклонённая или отменённая заявка остаётся в истории (её
 * не удаляют), поэтому и она запрещает удаление — правило lib/db/rooms.ts, deleteRoomCategory
 */
export const HAS_HISTORY_TEXT =
  "Удалить категорию нельзя: по ней уже есть история заявок или бронирований, включая отменённые и отклонённые. Чтобы история оставалась корректной, такую категорию нельзя удалить полностью.";

/** Отказ ручки категорий словами владельца; записи-помехи показывает ConflictList */
export function roomErrorText(data: Record<string, unknown>, attempted?: { unitsCount?: number | null; capacity?: number | null }): string {
  switch (data.error) {
    case "units_conflict": {
      const units = attempted?.unitsCount ?? 0;
      const needed = Number(data.needed);
      return `Нельзя оставить ${units} ${roomsWord(units)}: в ночь ${formatNightLabel(String(data.night))} заняты ${needed} ${roomsWord(needed)} этой категории. Сначала разберите записи ниже или оставьте не меньше ${needed}.`;
    }
    case "capacity_conflict": {
      const capacity = attempted?.capacity ?? 0;
      return `Нельзя уменьшить вместимость до ${capacity} ${guestsWord(capacity)}: в записях ниже гостей больше. Сначала измените число гостей в этих записях, перенесите их в другую категорию или закройте — затем уменьшите вместимость.`;
    }
    case "required_missing":
      return `У опубликованной категории эти поля должны быть заполнены: ${fieldList(data.fields)}.`;
    case "slug_taken":
      return "Этот адрес страницы уже занят другой категорией — выберите другой.";
    case "slug_locked":
      return "Адрес страницы закреплён после публикации и не меняется.";
    case "has_history":
      return `${HAS_HISTORY_TEXT} Если она больше не нужна для новых гостей, снимите её с продажи.`;
    case "already_published":
      return "Категория уже опубликована. Обновите страницу.";
    case "stale":
      return "Список категорий изменился — обновите страницу и повторите.";
    case "amenity_missing":
      return "Одно из отмеченных удобств только что удалили из каталога. Обновите страницу и отметьте удобства заново.";
    case "feature_incomplete":
      return "Чтобы показывать «Главное в номере» на странице номера, заполните заголовок и текст блока — или выключите показ.";
    case "card_specs_invalid":
      return "Характеристики карточки: не больше 4, каждая один раз, и у каждой, кроме вместимости, должно быть значение.";
    case "media_conflict":
      return "Фото этой категории изменили в другой вкладке. Ничего не сохранено. Нажмите «Показать актуальные фото» — набранный текст останется — и повторите правки фото.";
    case "media_missing":
      return "Одного из фото больше нет на сервере. Загрузите его заново.";
    case "media_trashed":
      return "Это фото уже удалено из хранилища (оно долго не использовалось). Загрузите его заново.";
    case "media_duplicate":
      return "Одно и то же фото добавлено дважды — оставьте одно.";
    case "media_too_many":
      return `Слишком много фото у одной категории: не больше ${ROOM_MEDIA_MAX}. Уберите лишние.`;
    case "not_found":
      return "Категория не найдена — возможно, её удалили. Обновите страницу.";
    case "invalid_input":
      return "Проверьте заполнение полей.";
    default:
      return "Не удалось сохранить. Попробуйте ещё раз.";
  }
}

function fieldList(fields: unknown): string {
  const keys = Array.isArray(fields) ? (fields as RoomCategoryFieldKey[]) : [];
  return keys.map((key) => `«${ROOM_FIELD_LABELS[key] ?? key}»`).join(", ");
}

/**
 * Записи, из-за которых правку не сохранить, — со ссылками на карточки. Ручка отдаёт строку на
 * номер категории; у заявки из нескольких номеров их несколько, поэтому показ сгруппирован по
 * заявке (даты, гость и статус у строк заявки общие) с числом её номеров этой категории.
 */
export function ConflictList({ records }: { records: ConflictRecord[] }) {
  if (records.length === 0) return null;
  const groups = new Map<number, ConflictRecord[]>();
  for (const record of records) {
    const group = groups.get(record.requestId);
    if (group) group.push(record);
    else groups.set(record.requestId, [record]);
  }
  return (
    <ul className="mt-2 flex flex-col gap-1.5">
      {[...groups].map(([requestId, rows]) => {
        const first = rows[0];
        return (
          <li key={requestId} className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
            <Link href={`/admin/bookings/${requestId}`} className="font-medium text-accent hover:underline">
              №{requestId}
            </Link>
            <span>{first.guestName}</span>
            <span className="opacity-70">{stayLabel(first.checkIn, first.checkOut)}</span>
            {rows.length === 1 ? (
              <span className="opacity-70">
                {first.guests} {guestsWord(first.guests)}
              </span>
            ) : (
              <span className="opacity-70">
                {rows.length} {roomsWord(rows.length)} этой категории, гостей: {rows.map((row) => row.guests).join(", ")}
              </span>
            )}
            <StatusBadge status={first.status} />
          </li>
        );
      })}
    </ul>
  );
}
