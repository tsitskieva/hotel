import type { ResolvedRoom } from "@/types";
import type { AvailabilityState } from "@/components/booking/useRoomAvailability";
import { roomBlockReason } from "@/components/booking/roomReasons";

/**
 * Состояние карточки.
 *  idle      — дат ещё нет, о занятости честно ничего не известно
 *  checking  — проверка идёт
 *  unchecked — проверить не удалось; отель подтвердит даты при обработке заявки
 *  withdrawn — сняли с продажи, пока гость был на странице
 *  capacity  — не вмещает выбранное число гостей (без состава гостей не бывает)
 *  busy      — занят на выбранные даты
 *  available — свободен и подходит
 *
 * Причина — общее правило roomBlockReason (components/booking/roomReasons.ts): вместимость
 * раньше занятости, потому что гостям, которые не помещаются, другие даты не помогут.
 */
export type RoomCatalogStatus =
  | "idle"
  | "checking"
  | "unchecked"
  | "withdrawn"
  | "busy"
  | "capacity"
  | "available";

export function roomCatalogStatus(
  room: ResolvedRoom,
  { availability, hasDates, guests }: { availability: AvailabilityState; hasDates: boolean; guests: number | null }
): RoomCatalogStatus {
  const reason = roomBlockReason(room, { availability, guests });
  if (reason === "withdrawn" || reason === "capacity") return reason;

  if (!hasDates) return "idle";
  if (availability.status === "loading" || availability.status === "idle") return "checking";
  if (availability.status === "error") return "unchecked";
  return reason === "busy" ? "busy" : "available";
}

/** Номер можно взять в бронирование только из этих состояний. */
export function isSelectable(status: RoomCatalogStatus): boolean {
  return status === "available" || status === "unchecked";
}
