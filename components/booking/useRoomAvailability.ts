"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useCatalog } from "@/components/catalog/CatalogProvider";
import { freeUnitsForStay } from "@/lib/availability";
import type { DateRange } from "@/types";

export type AvailabilityStatus = "idle" | "loading" | "error" | "ready";

export interface AvailabilityState {
  status: AvailabilityStatus;
  /** Заполняется только при status === "ready" */
  unavailableRoomIds: string[];
  /**
   * Категории, которые сняли с продажи уже после загрузки страницы: сервер ответил
   * `room_inactive`. Известны и без дат — их добавляет отказ при отправке заявки.
   */
  withdrawnRoomIds: string[];
}

interface Resolved {
  /** Для каких именно дат и какой попытки получен ответ */
  key: string;
  status: "ready" | "error";
  unavailableRoomIds: string[];
  withdrawnRoomIds: string[];
}

/** Ответ ручки: занятость категории — или отказ, потому что категорию сняли с продажи */
type RoomAnswer = { roomId: string; withdrawn: true } | { roomId: string; withdrawn: false; busy: boolean };

/**
 * Занятость всех номеров на выбранные даты.
 *
 * Заменяет собой блокировку занятых дат, которая раньше жила в календаре
 * внутри виджета: даты теперь вводятся полем, а «Подходящие варианты» честно
 * показывают, что свободно. Серверная проверка при создании брони остаётся
 * авторитетной — это подсказка гостю, а не замена защите.
 *
 * `extraWithdrawn` — категории, снятие которых стало известно иначе (отказ сервера при
 * отправке заявки). Снятая категория — не сбой проверки: остальные категории проверяются как
 * обычно, а она получает свою причину вместо общего «не удалось проверить занятость».
 */
export function useRoomAvailability(checkIn: string | null, checkOut: string | null, extraWithdrawn: string[]) {
  const { rooms } = useCatalog();
  const [resolved, setResolved] = useState<Resolved | null>(null);
  const [attempt, setAttempt] = useState(0);

  const enabled = Boolean(checkIn && checkOut && checkIn < checkOut);
  const key = enabled ? `${checkIn}|${checkOut}|${attempt}` : "";

  useEffect(() => {
    if (!enabled || !checkIn || !checkOut) return;

    /* Гость может быстро перебирать даты, и запросы возвращаются не в том
       порядке, в каком уходили. Отмена закрывает уже улетевшие запросы,
       флаг active — уже полученные, но устаревшие ответы, а сравнение key
       при чтении гарантирует, что показанный результат относится именно
       к текущим датам. */
    const controller = new AbortController();
    let active = true;

    Promise.all(
      rooms.map(async (room): Promise<RoomAnswer> => {
        const res = await fetch(`/api/availability?roomId=${encodeURIComponent(room.id)}`, {
          signal: controller.signal,
        });
        const data: { bookedRanges?: DateRange[]; error?: string } | null = await res.json().catch(() => null);
        if (data?.error === "room_inactive") return { roomId: room.id, withdrawn: true };
        if (!res.ok || !data) throw new Error("availability_request_failed");

        // То же правило, что на сервере при создании брони: тип занят, только если хотя бы
        // в одну из ночей заняты все его номера, а не при любой чужой брони на эти даты.
        const free = freeUnitsForStay(data.bookedRanges ?? [], room.unitsCount, checkIn, checkOut);
        return { roomId: room.id, withdrawn: false, busy: free === 0 };
      })
    )
      .then((answers) => {
        if (!active) return;
        setResolved({
          key,
          status: "ready",
          unavailableRoomIds: answers.filter((a) => !a.withdrawn && a.busy).map((a) => a.roomId),
          withdrawnRoomIds: answers.filter((a) => a.withdrawn).map((a) => a.roomId),
        });
      })
      .catch(() => {
        if (!active) return;
        setResolved({ key, status: "error", unavailableRoomIds: [], withdrawnRoomIds: [] });
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, [enabled, key, checkIn, checkOut, rooms]);

  const retryAvailability = useCallback(() => setAttempt((n) => n + 1), []);

  const availability = useMemo<AvailabilityState>(() => {
    const current = enabled && resolved?.key === key ? resolved : null;
    const withdrawnRoomIds = [...new Set([...(current?.withdrawnRoomIds ?? []), ...extraWithdrawn])];

    if (!enabled) return { status: "idle", unavailableRoomIds: [], withdrawnRoomIds };
    if (current) {
      return { status: current.status, unavailableRoomIds: current.unavailableRoomIds, withdrawnRoomIds };
    }
    // Ответ относится к прежним датам — значит по текущим проверка ещё идёт.
    return { status: "loading", unavailableRoomIds: [], withdrawnRoomIds };
  }, [enabled, key, resolved, extraWithdrawn]);

  return { availability, retryAvailability };
}
