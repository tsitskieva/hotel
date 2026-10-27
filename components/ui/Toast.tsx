"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type FocusEvent, type ReactNode } from "react";
import styles from "@/components/ui/Toast.module.css";

/**
 * Компактное уведомление справа сверху, одно на страницу. Каждый `show` (в том числе повтор того же текста) показывает
 * новое уведомление: прежнее заменяется, анимация появления, полоса и полный отсчёт `TOAST_MS` стартуют заново; стопки,
 * очереди и мигания нет, а таймеры прежнего показа сняты и новое скрыть не могут (каждый таймер знает номер своего показа).
 * Закрывается крестиком или само; уходит вправо тем же движением, которым выехало. Мышь таймер не останавливает; пока
 * внутри уведомления клавиатурный фокус (крестик), отсчёт стоит, после выхода продолжается с оставшегося времени.
 * Фокус уведомление не забирает; после закрытия крестиком он возвращается на кнопку, с которой уведомление вызвали.
 *
 * Скринридер: область `role="status"` существует в разметке всегда (живая область, появившаяся вместе с текстом, не
 * озвучивается), озвучиваемый текст — в ней, а видимая копия для него скрыта (`aria-hidden`), чтобы сообщение не читалось
 * дважды и вместе с кнопкой «Закрыть». Каждый показ озвучивается снова, даже с тем же текстом: область на миг очищается.
 *
 * Положение: под закреплённой шапкой (`--header-height`), у правого края; на узком экране — во всю ширину с полями.
 * Лента с `overflow: hidden` обрезает выезд за край экрана, поэтому горизонтального скролла нет. При
 * `prefers-reduced-motion` выезда нет, содержимое и таймер те же.
 */

export const TOAST_MS = 3000;
/** Длительность ухода: после неё уведомление убирается из разметки (чуть дольше анимации в Toast.module.css) */
const LEAVE_MS = 270;

export type ToastTone = "success" | "error";

interface ToastApi {
  show: (message: string, tone?: ToastTone) => void;
}

const Context = createContext<ToastApi | null>(null);

export function useToast(): ToastApi {
  const value = useContext(Context);
  if (!value) throw new Error("useToast вне ToastProvider");
  return value;
}

interface Current {
  message: string;
  tone: ToastTone;
  /** Номер показа: растёт с каждым `show`, от него зависят key (новая анимация и полоса) и охрана таймеров */
  serial: number;
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [current, setCurrent] = useState<Current | null>(null);
  const [leaving, setLeaving] = useState(false);
  const [paused, setPaused] = useState(false);
  const [announcement, setAnnouncement] = useState("");

  const serial = useRef(0);
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const removeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const announceTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** Элемент, на котором был фокус в момент показа (кнопка копирования): сюда возвращается фокус, если уведомление закрыли крестиком с клавиатуры */
  const opener = useRef<HTMLElement | null>(null);
  const remaining = useRef(TOAST_MS);
  const startedAt = useRef(0);

  const clearTimers = useCallback(() => {
    if (hideTimer.current) clearTimeout(hideTimer.current);
    if (removeTimer.current) clearTimeout(removeTimer.current);
    hideTimer.current = null;
    removeTimer.current = null;
  }, []);

  /** Убрать уведомление с номером `forSerial`; если за это время показано новое — ничего не делает */
  const dismiss = useCallback(
    (forSerial?: number) => {
      if (forSerial !== undefined && forSerial !== serial.current) return;
      clearTimers();
      const mine = serial.current;
      setLeaving(true);
      setAnnouncement("");
      removeTimer.current = setTimeout(() => {
        if (mine !== serial.current) return;
        setCurrent(null);
        setLeaving(false);
      }, LEAVE_MS);
    },
    [clearTimers],
  );

  const arm = useCallback(
    (ms: number) => {
      if (hideTimer.current) clearTimeout(hideTimer.current);
      const mine = serial.current;
      remaining.current = ms;
      startedAt.current = Date.now();
      hideTimer.current = setTimeout(() => dismiss(mine), ms);
    },
    [dismiss],
  );

  const show = useCallback(
    (message: string, tone: ToastTone = "success") => {
      clearTimers();
      const active = document.activeElement;
      if (active instanceof HTMLElement && !active.closest("[data-toast]")) opener.current = active;
      serial.current += 1;
      setLeaving(false);
      setPaused(false);
      setCurrent({ message, tone, serial: serial.current });
      arm(TOAST_MS);
      // Озвучивание: очистить и заново записать, чтобы одинаковое сообщение прозвучало снова
      setAnnouncement("");
      if (announceTimer.current) clearTimeout(announceTimer.current);
      const mine = serial.current;
      announceTimer.current = setTimeout(() => {
        if (mine === serial.current) setAnnouncement(message);
      }, 60);
    },
    [arm, clearTimers],
  );

  // Пауза — только от клавиатурного фокуса внутри уведомления; фокус от щелчка мышью (крестик закрывает сразу) не в счёт
  const pause = useCallback((event: FocusEvent<HTMLElement>) => {
    if (!event.target.matches(":focus-visible") || !hideTimer.current) return;
    clearTimeout(hideTimer.current);
    hideTimer.current = null;
    remaining.current = Math.max(remaining.current - (Date.now() - startedAt.current), 0);
    setPaused(true);
  }, []);

  const resume = useCallback(
    (event: FocusEvent<HTMLElement>) => {
      // Фокус перешёл внутри уведомления — пауза остаётся
      if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
      if (hideTimer.current || !paused) return;
      setPaused(false);
      arm(remaining.current);
    },
    [arm, paused],
  );

  useEffect(
    () => () => {
      clearTimers();
      if (announceTimer.current) clearTimeout(announceTimer.current);
    },
    [clearTimers],
  );

  const api = useMemo<ToastApi>(() => ({ show }), [show]);
  const error = current?.tone === "error";

  return (
    <Context.Provider value={api}>
      {children}
      <p role="status" aria-live="polite" aria-atomic="true" className="sr-only">
        {announcement}
      </p>
      {current && (
        // Лента во всю ширину экрана обрезает выезд, не перехватывает нажатия и не даёт горизонтального скролла
        <div className="pointer-events-none fixed inset-x-0 top-[calc(var(--header-height,4.5rem)+0.5rem)] z-[60] overflow-hidden px-4 pb-4 sm:px-6">
          <div className="flex justify-end">
            <div
              key={current.serial}
              data-toast
              data-tone={current.tone}
              data-state={leaving ? "closed" : "open"}
              onFocus={pause}
              onBlur={resume}
              className={`pointer-events-auto flex w-full max-w-sm flex-col overflow-hidden rounded-xl border bg-card shadow-lg sm:w-auto sm:min-w-[16rem] ${
                leaving ? styles.leave : styles.enter
              } ${error ? "border-red-300" : "border-foreground/10"}`}
            >
              <div className="flex items-center gap-3 py-3 pl-4 pr-2">
                <span
                  aria-hidden
                  className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-white ${error ? "bg-red-700" : "bg-accent-deep"}`}
                >
                  {error ? (
                    <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth={2.4} strokeLinecap="round">
                      <path d="M12 6.5v7M12 17.5h.01" />
                    </svg>
                  ) : (
                    <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round">
                      <path d="M5.5 12.5 10 17l8.5-9.5" />
                    </svg>
                  )}
                </span>
                <p aria-hidden className="min-w-0 flex-1 text-sm font-medium leading-snug">
                  {current.message}
                </p>
                <button
                  type="button"
                  onClick={() => {
                    // Крестик исчезает вместе с уведомлением — фокус не должен пропасть в начало страницы
                    if (document.activeElement?.closest("[data-toast]")) opener.current?.focus({ preventScroll: true });
                    dismiss(current.serial);
                  }}
                  aria-label="Закрыть уведомление"
                  className="inline-flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-full text-xl leading-none text-foreground/70 transition hover:bg-accent-soft hover:text-foreground focus-visible:outline-2 focus-visible:outline-accent"
                >
                  <span aria-hidden>×</span>
                </button>
              </div>
              {/* Полоса только показывает остаток, отсчёт ведёт таймер выше */}
              <div aria-hidden className="h-0.5 bg-foreground/5 motion-reduce:hidden">
                <div
                  data-paused={paused}
                  style={{ ["--toast-ms" as string]: `${TOAST_MS}ms` }}
                  className={`${styles.bar} h-full w-full ${error ? "bg-red-700" : "bg-accent"}`}
                />
              </div>
            </div>
          </div>
        </div>
      )}
    </Context.Provider>
  );
}
