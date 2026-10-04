"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { StayCalendar } from "@/components/booking/StayCalendar";
import { formatDate, nightsWord } from "@/components/booking/formatting";
import { MAX_STAY_NIGHTS, bookingHorizonEnd } from "@/lib/availability";
import { nightsBetween } from "@/lib/pricing";
import type { StayCalendarRules } from "@/lib/stayCalendar";

const triggerClass =
  "w-full rounded-xl border border-black/10 bg-background px-3 py-2.5 text-left text-sm outline-none " +
  "focus:border-accent focus-visible:border-accent disabled:opacity-60";

/** Ширина, с которой в колонку встают два месяца: 2 × 7 клеток по 42 px, промежуток и поля карточки */
const TWO_MONTHS_WIDTH = 660;
/** Что в колонке занимает не клетки: поля и рамка карточки календаря. Клетка сужается, когда 7 штук по 42 px не помещаются */
const CARD_CHROME = 34;
const DEFAULT_CELL = 42;

interface Props {
  today: string;
  checkIn: string;
  checkOut: string;
  /** Заезд не меняется — гость уже заехал */
  checkInLocked: boolean;
  /** Даты существующей заявки: при правке их можно оставить как есть, даже если они в прошлом */
  keep?: { checkIn: string; checkOut: string };
  onChange: (checkIn: string, checkOut: string) => void;
}

/**
 * Даты заявки в админке — те же поля «Заезд» / «Выезд» и тот же календарь, что у гостя
 * (`StayCalendar`), вместо системных `<input type="date">`. Ручного ввода даты нет, поэтому
 * границы (прошлое, горизонт, срок) обойти нельзя: календарь не даёт выбрать недоступный день, а
 * сервер проверяет те же границы ещё раз.
 *
 * Форма получает даты только готовой парой: пока выбран заезд и не выбран выезд, выбор живёт
 * здесь, и поля формы остаются прежними — заявку нельзя отправить с «половиной» диапазона.
 */
export function StayDatesField({ today, checkIn, checkOut, checkInLocked, keep, onChange }: Props) {
  const [open, setOpen] = useState(false);
  // Выбор в процессе: заезд уже нажат, выезд ещё нет. null — идёт показ значений формы.
  const [pending, setPending] = useState<string | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const checkInRef = useRef<HTMLButtonElement>(null);
  const checkOutRef = useRef<HTMLButtonElement>(null);
  const [twoMonths, setTwoMonths] = useState(false);
  const [cell, setCell] = useState(DEFAULT_CELL);

  // Число месяцев — по ширине места под календарём: рядом с боковым меню админки окно в 1024 px
  // даёт колонке меньше, чем нужно двум месяцам
  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const update = () => {
      setTwoMonths(root.clientWidth >= TWO_MONTHS_WIDTH);
      setCell(Math.min(DEFAULT_CELL, Math.floor((root.clientWidth - CARD_CHROME) / 7)));
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(root);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!open) return;
    function onPointerDown(e: MouseEvent) {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) close();
    }
    document.addEventListener("mousedown", onPointerDown);
    return () => document.removeEventListener("mousedown", onPointerDown);
  }, [open]);

  function close() {
    setOpen(false);
    setPending(null);
  }

  function handleKeyDown(e: React.KeyboardEvent) {
    if (e.key !== "Escape" || !open) return;
    e.stopPropagation();
    // Фокус остаётся на месте, откуда пришёл гость: если он был внутри календаря — на поле заезда
    const focusInPanel = panelRef.current?.contains(document.activeElement);
    close();
    if (focusInPanel) (checkInLocked ? checkOutRef : checkInRef).current?.focus();
  }

  const rules: StayCalendarRules = {
    notBefore: today,
    notAfter: bookingHorizonEnd(today),
    maxNights: MAX_STAY_NIGHTS,
    fixedCheckIn: checkInLocked,
    keep,
  };

  function handleCalendarChange(nextCheckIn: string | null, nextCheckOut: string | null) {
    if (nextCheckIn && nextCheckOut) {
      setPending(null);
      onChange(nextCheckIn, nextCheckOut);
    } else {
      setPending(nextCheckIn);
    }
  }

  const shownCheckIn = pending ?? checkIn;
  const shownCheckOut = pending ? null : checkOut;
  const nights = checkIn && checkOut ? nightsBetween(checkIn, checkOut) : 0;

  return (
    <div ref={rootRef} onKeyDown={handleKeyDown} className="flex flex-col gap-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="flex flex-col gap-1.5 min-w-0">
          <label htmlFor="booking-check-in" className="text-sm font-medium">
            Заезд
          </label>
          <button
            ref={checkInRef}
            id="booking-check-in"
            type="button"
            disabled={checkInLocked}
            aria-expanded={open}
            aria-controls="booking-dates-calendar"
            onClick={() => setOpen((v) => !v)}
            className={triggerClass}
          >
            {shownCheckIn ? formatDate(shownCheckIn) : "Выберите дату"}
          </button>
          {checkInLocked && <p className="text-xs opacity-60">Гость уже заехал — дата заезда не меняется</p>}
        </div>
        <div className="flex flex-col gap-1.5 min-w-0">
          <label htmlFor="booking-check-out" className="text-sm font-medium">
            Выезд
          </label>
          <button
            ref={checkOutRef}
            id="booking-check-out"
            type="button"
            aria-expanded={open}
            aria-controls="booking-dates-calendar"
            onClick={() => setOpen((v) => !v)}
            className={triggerClass}
          >
            {shownCheckOut ? formatDate(shownCheckOut) : "Выберите дату"}
          </button>
          {nights > 0 && !pending && (
            <p className="text-xs opacity-60">
              {nights} {nightsWord(nights)}
            </p>
          )}
        </div>
      </div>
      {open && (
        <div id="booking-dates-calendar" ref={panelRef}>
          <StayCalendar
            rules={rules}
            checkIn={shownCheckIn}
            checkOut={shownCheckOut}
            onChange={handleCalendarChange}
            months={twoMonths ? 2 : 1}
            cellSize={cell < DEFAULT_CELL ? cell : undefined}
            cardClassName="border border-black/10 bg-background"
          />
        </div>
      )}
    </div>
  );
}
