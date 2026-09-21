"use client";

import { ru } from "date-fns/locale";
import { useEffect, useState } from "react";
import { DayPicker, type DateRange as PickerRange, type Matcher } from "react-day-picker";
import "react-day-picker/style.css";
import { useCatalog } from "@/components/catalog/CatalogProvider";
import { fullyBookedNights } from "@/lib/availability";
import { hotelToday } from "@/lib/dates";
import type { DateRange } from "@/types";

/**
 * Эти два перевода намеренно идут по ЛОКАЛЬНОМУ времени браузера, в отличие от всего
 * остального в проекте. DayPicker работает с `Date` как с «календарным днём в поясе
 * браузера»: день, по которому гость щёлкнул, приходит сюда локальной полуночью, и день,
 * который мы просим подсветить или заблокировать, он тоже сопоставляет локально. Перевод
 * этих дат в пояс отеля сдвинул бы выбор гостя на сутки — то есть сломал бы именно то,
 * что чинится в остальном коде. Пояс отеля попадает сюда только через `hotelToday()` ниже:
 * там он определяет, КАКАЯ дата считается сегодняшней, а не как она превращается в `Date`.
 */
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
  /** Известен — календарь заодно блокирует занятые даты этого номера. Не известен (ещё
   *  не выбран или поиск идёт по всему отелю) — блокируются только прошедшие даты. */
  roomId?: string | null;
  checkIn: string | null;
  checkOut: string | null;
  onChange: (checkIn: string | null, checkOut: string | null) => void;
}

export function DateRangePicker({ roomId, checkIn, checkOut, onChange }: Props) {
  const { rooms } = useCatalog();
  const [bookedRanges, setBookedRanges] = useState<DateRange[]>([]);

  useEffect(() => {
    if (!roomId) return;
    fetch(`/api/availability?roomId=${encodeURIComponent(roomId)}`)
      .then((res) => res.json())
      .then((data) => setBookedRanges(data.bookedRanges ?? []))
      .catch(() => setBookedRanges([]));
  }, [roomId]);

  // roomId может стать null уже после того, как ranges для прежнего номера подгрузились —
  // здесь, а не в эффекте, отсекаем их, чтобы не блокировать чужие занятые даты.
  // Блокируются только ночи, когда заняты ВСЕ номера типа: одна чужая бронь при нескольких
  // номерах дату не закрывает (то же правило, что на сервере, — lib/availability.ts).
  const unitsCount = rooms.find((r) => r.id === roomId)?.unitsCount ?? 0;
  const disabledMatchers: Matcher[] = [
    // Прошедшее — по времени отеля: у гостя в другом поясе своё «сегодня» может отличаться
    { before: toDate(hotelToday()) },
    ...(roomId && unitsCount > 0 ? fullyBookedNights(bookedRanges, unitsCount).map(toDate) : []),
  ];

  const selected: PickerRange | undefined =
    checkIn || checkOut
      ? {
          from: checkIn ? toDate(checkIn) : undefined,
          to: checkOut ? toDate(checkOut) : undefined,
        }
      : undefined;

  return (
    <DayPicker
      mode="range"
      locale={ru}
      selected={selected}
      onSelect={(range) => {
        // На первый клик DayPicker в режиме range уже отдаёт {from, to} с одной и той же
        // датой (диапазон в один день) — не подставляем её в «выезд», иначе поле заполняется
        // тем, что гость ещё не выбирал. «Выезд» появляется только вторым, более поздним кликом.
        const from = range?.from ?? null;
        const to = range?.to && range.to.getTime() !== range.from?.getTime() ? range.to : null;
        onChange(from ? toISODate(from) : null, to ? toISODate(to) : null);
      }}
      disabled={disabledMatchers}
      excludeDisabled
      numberOfMonths={1}
      className="rounded-2xl bg-card p-4 shadow-sm"
    />
  );
}
