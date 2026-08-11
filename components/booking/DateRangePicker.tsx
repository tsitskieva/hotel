"use client";

import { ru } from "date-fns/locale";
import { useEffect, useState } from "react";
import { DayPicker, type DateRange as PickerRange, type Matcher } from "react-day-picker";
import "react-day-picker/style.css";
import type { DateRange } from "@/types";

function toDate(value: string): Date {
  return new Date(`${value}T00:00:00`);
}

function toISODate(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

interface Props {
  roomId: string | null;
  checkIn: string | null;
  checkOut: string | null;
  onChange: (checkIn: string | null, checkOut: string | null) => void;
}

export function DateRangePicker({ roomId, checkIn, checkOut, onChange }: Props) {
  const [bookedRanges, setBookedRanges] = useState<DateRange[]>([]);

  useEffect(() => {
    if (!roomId) return;
    fetch(`/api/availability?roomId=${encodeURIComponent(roomId)}`)
      .then((res) => res.json())
      .then((data) => setBookedRanges(data.bookedRanges ?? []))
      .catch(() => setBookedRanges([]));
  }, [roomId]);

  const disabledMatchers: Matcher[] = [
    { before: new Date(new Date().toDateString()) },
    ...bookedRanges.map((range) => ({
      from: toDate(range.checkIn),
      to: toDate(range.checkOut),
    })),
  ];

  const selected: PickerRange | undefined =
    checkIn || checkOut
      ? {
          from: checkIn ? toDate(checkIn) : undefined,
          to: checkOut ? toDate(checkOut) : undefined,
        }
      : undefined;

  if (!roomId) {
    return (
      <p className="text-sm opacity-60 rounded-2xl border border-dashed border-accent/30 p-6 text-center w-full lg:w-72">
        Сначала выберите номер
      </p>
    );
  }

  return (
    <DayPicker
      mode="range"
      locale={ru}
      selected={selected}
      onSelect={(range) => {
        onChange(range?.from ? toISODate(range.from) : null, range?.to ? toISODate(range.to) : null);
      }}
      disabled={disabledMatchers}
      excludeDisabled
      numberOfMonths={1}
      className="rounded-2xl bg-card p-4 shadow-sm"
    />
  );
}
