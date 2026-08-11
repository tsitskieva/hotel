"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { siteConfig } from "@/config/site.config";
import type { DateRange } from "@/types";

export type AvailabilityStatus = "idle" | "loading" | "error" | "ready";

export interface AvailabilityState {
  status: AvailabilityStatus;
  /** Заполняется только при status === "ready" */
  unavailableRoomIds: string[];
}

/** Те же правила пересечения, что и на сервере при создании брони. */
function rangesOverlap(aStart: string, aEnd: string, bStart: string, bEnd: string): boolean {
  return aStart < bEnd && bStart < aEnd;
}

const IDLE: AvailabilityState = { status: "idle", unavailableRoomIds: [] };
const LOADING: AvailabilityState = { status: "loading", unavailableRoomIds: [] };

interface Resolved {
  /** Для каких именно дат и какой попытки получен ответ */
  key: string;
  status: "ready" | "error";
  unavailableRoomIds: string[];
}

/**
 * Занятость всех номеров на выбранные даты.
 *
 * Заменяет собой блокировку занятых дат, которая раньше жила в календаре
 * внутри виджета: даты теперь вводятся полем, а «Доступные номера» честно
 * показывают, что свободно. Серверная проверка при создании брони остаётся
 * авторитетной — это подсказка гостю, а не замена защите.
 */
export function useRoomAvailability(checkIn: string | null, checkOut: string | null) {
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
      siteConfig.rooms.map(async (room) => {
        const res = await fetch(`/api/availability?roomId=${encodeURIComponent(room.id)}`, {
          signal: controller.signal,
        });
        if (!res.ok) throw new Error("availability_request_failed");

        const data: { bookedRanges?: DateRange[] } = await res.json();
        const busy = (data.bookedRanges ?? []).some((range) =>
          rangesOverlap(checkIn, checkOut, range.checkIn, range.checkOut)
        );
        return busy ? room.id : null;
      })
    )
      .then((ids) => {
        if (!active) return;
        setResolved({
          key,
          status: "ready",
          unavailableRoomIds: ids.filter((id): id is string => id !== null),
        });
      })
      .catch(() => {
        if (!active) return;
        setResolved({ key, status: "error", unavailableRoomIds: [] });
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, [enabled, key, checkIn, checkOut]);

  const retryAvailability = useCallback(() => setAttempt((n) => n + 1), []);

  const availability = useMemo<AvailabilityState>(() => {
    if (!enabled) return IDLE;
    if (resolved?.key === key) {
      return { status: resolved.status, unavailableRoomIds: resolved.unavailableRoomIds };
    }
    // Ответ относится к прежним датам — значит по текущим проверка ещё идёт.
    return LOADING;
  }, [enabled, key, resolved]);

  return { availability, retryAvailability };
}
