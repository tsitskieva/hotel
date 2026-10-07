"use client";

import { useEffect, useMemo, useState } from "react";
import type { NearestStaysResult } from "@/lib/nearestStays";

export type NearestStatus = "idle" | "loading" | "ready" | "error";

export interface NearestState extends NearestStaysResult {
  status: NearestStatus;
}

const EMPTY: NearestStaysResult = { byRoom: {}, anyRoom: null };

/**
 * Ближайшие свободные даты — один запрос на поиск, а не на карточку. Считает сервер той же
 * проверкой, что заявку при отправке (lib/nearestStays.ts); браузер присылает только даты и
 * число гостей.
 *
 * `needed` решает вызывающая сторона: запрос нужен, когда проверка занятости готова и хотя бы
 * одна категория занята на эти даты. Устаревшие ответы отбрасываются так же, как в
 * useRoomAvailability: отмена запроса и сравнение ключа при чтении.
 */
export function useNearestStays({
  checkIn,
  checkOut,
  guests,
  needed,
  busyKey,
}: {
  checkIn: string | null;
  checkOut: string | null;
  /** Состав гостей; `null` — гость его не указывал: ищем по датам и занятости, без вместимости */
  guests: number | null;
  needed: boolean;
  /** Меняется вместе с набором занятых категорий — тогда варианты ищутся заново */
  busyKey: string;
}): NearestState {
  const key = needed && checkIn && checkOut ? `${checkIn}|${checkOut}|${guests ?? ""}|${busyKey}` : "";
  const [resolved, setResolved] = useState<{ key: string; status: "ready" | "error"; data: NearestStaysResult } | null>(
    null
  );

  useEffect(() => {
    if (!key || !checkIn || !checkOut) return;
    const controller = new AbortController();
    let active = true;
    const query = new URLSearchParams({ checkIn, checkOut });
    if (guests !== null) query.set("guests", String(guests));

    fetch(`/api/availability/nearest?${query}`, { signal: controller.signal })
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error("nearest_request_failed"))))
      .then((data: NearestStaysResult) => {
        if (active) setResolved({ key, status: "ready", data: { byRoom: data.byRoom ?? {}, anyRoom: data.anyRoom ?? null } });
      })
      .catch(() => {
        if (active) setResolved({ key, status: "error", data: EMPTY });
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, [key, checkIn, checkOut, guests]);

  return useMemo<NearestState>(() => {
    if (!key) return { status: "idle", ...EMPTY };
    if (resolved?.key === key) return { status: resolved.status, ...resolved.data };
    return { status: "loading", ...EMPTY };
  }, [key, resolved]);
}
