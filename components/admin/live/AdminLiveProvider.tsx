"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";

/** Формат ответа /api/admin/live — держим в одном месте, дублировать негде: файл серверный. */
export interface RecentPendingSummary {
  id: number;
  guestName: string;
  checkIn: string;
  checkOut: string;
  /** Сколько номеров в заявке (задача 11, этап 2); 1 — обычная одиночная заявка */
  roomsCount: number;
}

interface LiveDashboard {
  arrivals: number;
  departures: number;
  freeUnits: number;
  totalUnits: number;
}

interface LiveResponse {
  newRequests: number;
  newestPendingId: number;
  recentPending: RecentPendingSummary[];
  dashboard: LiveDashboard;
}

export interface LiveToast {
  /** Сколько заявок накопилось с последнего показа — не уменьшается, пока тост не закрыт */
  count: number;
  latest: RecentPendingSummary;
}

interface AdminLiveValue {
  /** null, пока не пришёл первый ответ опроса — до этого дашборд показывает серверные initial-значения */
  data: LiveResponse | null;
  /** Сессия истекла (401) — опрос остановлен, ничего дальше не покажет как ошибку */
  sessionExpired: boolean;
  toast: LiveToast | null;
  dismissToast: () => void;
}

const AdminLiveContext = createContext<AdminLiveValue | null>(null);

/** Опрос — раз в полминуты; читается на каждый poll. Вынесено ради единственного места правки. */
const POLL_INTERVAL_MS = 30_000;

export function useAdminLive(): AdminLiveValue {
  const ctx = useContext(AdminLiveContext);
  if (!ctx) throw new Error("useAdminLive: нет AdminLiveProvider выше по дереву");
  return ctx;
}

export function AdminLiveProvider({
  initialNewestPendingId,
  children,
}: {
  /**
   * Максимальный id заявки, ждущей ответа, на момент серверного рендера layout — отправная
   * точка «уже показанного» (задача 7, PANORAMA-FEEDBACK-PLAN.md). Не 0 и не значение из первого
   * опроса: иначе заявка, пришедшая между рендером и первым опросом, тихо считалась бы известной.
   */
  initialNewestPendingId: number;
  children: React.ReactNode;
}) {
  const [data, setData] = useState<LiveResponse | null>(null);
  const [sessionExpired, setSessionExpired] = useState(false);
  const [toast, setToast] = useState<LiveToast | null>(null);

  // useRef, не useState: продвижение курсора само по себе не должно перерисовывать дерево —
  // перерисовку и так вызывает setData/setToast на том же тике.
  const lastAnnouncedId = useRef(initialNewestPendingId);
  const stoppedRef = useRef(false);

  const poll = useCallback(async () => {
    if (stoppedRef.current) return;
    let response: Response;
    try {
      response = await fetch("/api/admin/live", { cache: "no-store" });
    } catch {
      // Сеть моргнула — просто пропускаем тик, следующий опрос попробует снова
      return;
    }

    if (response.status === 401) {
      // Сессия истекла: останавливаемся тихо, без редиректа — это фоновая проверка, а не
      // ответ на действие администратора (там 401 обрабатывает сама форма/кнопка).
      stoppedRef.current = true;
      setSessionExpired(true);
      return;
    }
    if (!response.ok) return;

    const json = (await response.json().catch(() => null)) as LiveResponse | null;
    if (!json) return;

    setData(json);

    const news = json.recentPending.filter((b) => b.id > lastAnnouncedId.current);
    if (news.length > 0) {
      setToast((prev) => ({
        // news отсортирован по id убыванию (как отдаёт recentPendingSummaries) — news[0] самый свежий
        count: Math.max(prev?.count ?? 0, news.length),
        latest: news[0],
      }));
    }
  }, []);

  useEffect(() => {
    let interval: ReturnType<typeof setInterval> | null = null;

    function start() {
      if (interval || stoppedRef.current) return;
      void poll();
      interval = setInterval(poll, POLL_INTERVAL_MS);
    }
    function stop() {
      if (interval) {
        clearInterval(interval);
        interval = null;
      }
    }

    if (document.visibilityState === "visible") start();

    function onVisibilityChange() {
      if (document.visibilityState === "visible") start();
      else stop();
    }

    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      document.removeEventListener("visibilitychange", onVisibilityChange);
      stop();
    };
  }, [poll]);

  const dismissToast = useCallback(() => {
    setToast(null);
    // Продвигаем курсор до истинного максимума, а не до максимума в recentPending: список
    // ограничен 20 записями, а курсор обязан учитывать все — иначе при всплеске больше 20
    // заявок часть из них после закрытия тоста снова считалась бы новой.
    setData((current) => {
      if (current) lastAnnouncedId.current = Math.max(lastAnnouncedId.current, current.newestPendingId);
      return current;
    });
  }, []);

  return (
    <AdminLiveContext.Provider value={{ data, sessionExpired, toast, dismissToast }}>
      {children}
    </AdminLiveContext.Provider>
  );
}
