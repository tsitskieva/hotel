"use client";

import { useEffect, useRef, useState } from "react";
import { formatDate } from "@/components/booking/formatting";
import { FieldProblem } from "@/components/ui/FieldProblem";
import { hotelDateOf } from "@/lib/dates";
import { useFieldValidation } from "@/lib/useFieldValidation";
import { formatHoldTime } from "@/lib/roomHold";

const fieldClass =
  "w-full rounded-xl border border-black/10 bg-background px-3 py-2.5 text-sm outline-none focus:border-accent disabled:opacity-60";

/**
 * Выбор нового срока удержания (задача 6). Поля — настенное время отеля: момент из них
 * собирает сервер, поэтому администратор в другом поясе видит и вводит то же, что и отель.
 * Правила срока и отказы — на сервере (lib/holdExtension.ts); здесь только поля и границы
 * календаря, чтобы заведомо неверную дату нельзя было выбрать.
 */
export function HoldExtensionForm({
  suggestion,
  today,
  checkIn,
  current,
  busy,
  error,
  onSubmit,
  onCancel,
  multiRoom = false,
}: {
  /** Предложенный срок — поля открываются заполненными */
  suggestion: Date;
  /** «Сегодня» отеля — нижняя граница даты */
  today: string;
  /** Дата заезда — верхняя граница: срок не позже конца этого дня */
  checkIn: string;
  /** Текущий срок одной строкой: «держит номер до …» или «срок вышел …» */
  current: string;
  busy: boolean;
  error: string | null;
  onSubmit: (date: string, time: string) => void;
  onCancel: () => void;
  /** Заявка на несколько номеров (задача 11) — тексты во множественном числе */
  multiRoom?: boolean;
}) {
  const [date, setDate] = useState(() => hotelDateOf(suggestion));
  const [time, setTime] = useState(() => formatHoldTime(suggestion));
  const dateRef = useRef<HTMLInputElement>(null);
  const validation = useFieldValidation();

  // Границы те же, что у календаря: не раньше сегодняшнего дня отеля и не позже дня заезда; время обязательно.
  // Красными поля становятся после ухода из них или попытки продлить; сервер проверяет срок заново
  const problems = {
    date: !date ? "Укажите дату" : date < today || date > checkIn ? `Дата — от ${formatDate(today)} до ${formatDate(checkIn)}` : undefined,
    time: time ? undefined : "Укажите время",
  };

  // Открыли форму — фокус в первое поле, а не в начало страницы. Один раз: ref-колбэк
  // срабатывал бы на каждой перерисовке и уводил фокус из поля времени при вводе.
  useEffect(() => dateRef.current?.focus(), []);

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (validation.submit(problems, ["date", "time"], (key) => `hold-extension-${key}`)) onSubmit(date, time);
      }}
      noValidate
      className="flex flex-col gap-4"
    >
      <div>
        <p className="text-sm font-medium">{multiRoom ? "Продлить удержание номеров" : "Продлить удержание номера"}</p>
        <p className="mt-0.5 text-xs opacity-60">Сейчас: {current}</p>
      </div>
      <div className="grid gap-4 sm:grid-cols-2 sm:max-w-md">
        <div className="flex flex-col gap-1.5">
          <label htmlFor="hold-extension-date" className="text-sm font-medium">
            Держать до — дата
          </label>
          <input
            id="hold-extension-date"
            type="date"
            required
            ref={dateRef}
            value={date}
            min={today}
            max={checkIn}
            onChange={(e) => setDate(e.target.value)}
            onBlur={() => validation.touch("date")}
            aria-invalid={validation.invalid("date", problems.date)}
            aria-describedby="hold-extension-hint hold-extension-date-problem"
            className={fieldClass}
          />
          <FieldProblem id="hold-extension-date-problem" text={validation.checked("date") ? problems.date : undefined} />
        </div>
        <div className="flex flex-col gap-1.5">
          <label htmlFor="hold-extension-time" className="text-sm font-medium">
            Время
          </label>
          <input
            id="hold-extension-time"
            type="time"
            required
            value={time}
            onChange={(e) => setTime(e.target.value)}
            onBlur={() => validation.touch("time")}
            aria-invalid={validation.invalid("time", problems.time)}
            aria-describedby="hold-extension-hint hold-extension-time-problem"
            className={fieldClass}
          />
          <FieldProblem id="hold-extension-time-problem" text={validation.checked("time") ? problems.time : undefined} />
        </div>
      </div>
      <p id="hold-extension-hint" className="text-xs opacity-60">
        Время отеля. Не позже конца дня заезда — {formatDate(checkIn)}.{" "}
        {multiRoom ? "Номера проверим на занятость при сохранении." : "Номер проверим на занятость при сохранении."}
      </p>
      {error && (
        <p role="alert" className="text-sm text-red-600">
          {error}
        </p>
      )}
      <div className="flex flex-col-reverse gap-2 sm:flex-row">
        <button
          type="button"
          onClick={onCancel}
          disabled={busy}
          className="rounded-xl border border-black/10 px-4 py-2 text-sm hover:bg-accent-soft/60 transition disabled:opacity-50"
        >
          Отмена
        </button>
        <button
          type="submit"
          disabled={busy}
          className="rounded-xl bg-accent text-white px-4 py-2 text-sm font-medium hover:brightness-110 transition disabled:opacity-60"
        >
          {busy ? "Сохраняем…" : "Продлить"}
        </button>
      </div>
    </form>
  );
}
