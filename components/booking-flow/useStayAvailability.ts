"use client";

import { useEffect, useState } from "react";
import type { DraftAvailability } from "@/lib/bookingDraft";

type Settled = Extract<DraftAvailability, { status: "ready" | "error" | "rejected" }>;

interface StayAvailabilityResponse {
  rooms?: { roomId: string; free: number }[];
  error?: string;
}

/**
 * Наличие категорий на даты заявки — ответ `GET /api/availability/stay`, то есть ровно то
 * число, по которому сервер потом примет заявку (`freeUnitsOf`). Страница не считает занятость
 * сама. Ответ привязан к ключу «даты + повтор»: ответ на прежние даты новым не становится,
 * пока идёт новый запрос, показывается «проверяем».
 */
/**
 * Свободно номеров по категориям прямо сейчас — тот же ответ `GET /api/availability/stay`, но разовым
 * запросом (перед отправкой заявки). Это проверка, а не удержание: номер за гостем она не оставляет.
 */
export async function fetchStayFree(checkIn: string, checkOut: string): Promise<Settled> {
  try {
    const response = await fetch(`/api/availability/stay?${new URLSearchParams({ checkIn, checkOut })}`, { cache: "no-store" });
    const body = (await response.json().catch(() => ({}))) as StayAvailabilityResponse;
    if (response.ok && Array.isArray(body.rooms)) {
      return { status: "ready", free: Object.fromEntries(body.rooms.map((room) => [room.roomId, room.free])) };
    }
    if (body.error === "invalid_dates" || body.error === "past_date" || body.error === "beyond_horizon") {
      return { status: "rejected", error: body.error };
    }
    if (response.status === 400) return { status: "rejected", error: "invalid_dates" };
    return { status: "error" };
  } catch {
    return { status: "error" };
  }
}

export function useStayAvailability(
  checkIn: string | null,
  checkOut: string | null
): { availability: DraftAvailability; retry: () => void } {
  const [attempt, setAttempt] = useState(0);
  const key = checkIn && checkOut ? `${checkIn}|${checkOut}|${attempt}` : null;
  const [settled, setSettled] = useState<{ key: string; value: Settled } | null>(null);

  useEffect(() => {
    if (!key || !checkIn || !checkOut) return;
    const controller = new AbortController();
    const query = new URLSearchParams({ checkIn, checkOut });

    fetch(`/api/availability/stay?${query}`, { signal: controller.signal, cache: "no-store" })
      .then(async (response): Promise<Settled> => {
        const body = (await response.json().catch(() => ({}))) as StayAvailabilityResponse;
        if (response.ok && Array.isArray(body.rooms)) {
          return { status: "ready", free: Object.fromEntries(body.rooms.map((room) => [room.roomId, room.free])) };
        }
        if (body.error === "invalid_dates" || body.error === "past_date" || body.error === "beyond_horizon") {
          return { status: "rejected", error: body.error };
        }
        // Схема запроса не прошла (`invalid_input`) — для гостя это те же «непонятные даты»
        if (response.status === 400) return { status: "rejected", error: "invalid_dates" };
        return { status: "error" };
      })
      .catch((): Settled | null => (controller.signal.aborted ? null : { status: "error" }))
      .then((value) => {
        if (value && !controller.signal.aborted) setSettled({ key, value });
      });

    return () => controller.abort();
  }, [key, checkIn, checkOut]);

  const availability: DraftAvailability = !key ? { status: "idle" } : settled?.key === key ? settled.value : { status: "loading" };
  return { availability, retry: () => setAttempt((n) => n + 1) };
}
