"use client";

import { useEffect, useMemo, useState } from "react";
import { useCatalog } from "@/components/catalog/CatalogProvider";
import { RoomNearestDates } from "@/components/booking/NearestDates";
import { StayCalendar } from "@/components/booking/StayCalendar";
import { MAX_STAY_NIGHTS, bookingWindow, fullyBookedNights, nightsOf } from "@/lib/availability";
import type { StayCalendarRules } from "@/lib/stayCalendar";
import type { DateRange } from "@/types";

interface Props {
  /** Известен — календарь заодно блокирует занятые даты этого номера. Не известен (ещё
   *  не выбран или поиск идёт по всему отелю) — блокируются только прошедшие даты. */
  roomId?: string | null;
  checkIn: string | null;
  checkOut: string | null;
  onChange: (checkIn: string | null, checkOut: string | null) => void;
  /**
   * Гость выбрал предложенные свободные даты (диапазон задевал занятую ночь). Полоса дат
   * меняет даты во всей форме, закрывает календарь и возвращает фокус в поле.
   */
  onSuggestedPick?: (checkIn: string, checkOut: string) => void;
}

/**
 * Календарь гостевых форм: общий `StayCalendar` с правилами гостя — прошлое, горизонт
 * бронирования и срок проживания (те же границы, что на сервере) плюс занятость категории.
 *
 * Занятая ночь 6→7 декабря запрещает ЗАЕЗД 6-го, но не ВЫЕЗД 6-го: гость, выезжающий 6-го, эту
 * ночь не занимает (правило — lib/stayCalendar.ts). Клик раньше заезда или по уже выбранному
 * диапазону начинает выбор заново: так диапазон не может перешагнуть занятую ночь «назад».
 */
export function DateRangePicker({ roomId, checkIn, checkOut, onChange, onSuggestedPick }: Props) {
  const { rooms } = useCatalog();
  const [loaded, setLoaded] = useState<{ roomId: string; ranges: DateRange[] } | null>(null);

  useEffect(() => {
    if (!roomId) return;
    let active = true;
    fetch(`/api/availability?roomId=${encodeURIComponent(roomId)}`)
      .then((res) => (res.ok ? res.json() : { bookedRanges: [] }))
      .then((data: { bookedRanges?: DateRange[] }) => {
        if (active) setLoaded({ roomId, ranges: data.bookedRanges ?? [] });
      })
      .catch(() => {
        if (active) setLoaded({ roomId, ranges: [] });
      });
    return () => {
      active = false;
    };
  }, [roomId]);

  // Занятость прежнего номера к новому не относится — берём ответ только для текущего.
  // Блокируются только ночи, когда заняты ВСЕ номера типа: одна чужая бронь при нескольких
  // номерах дату не закрывает (то же правило, что на сервере, — lib/availability.ts).
  const unitsCount = rooms.find((r) => r.id === roomId)?.unitsCount ?? 0;
  const fullNights = useMemo(() => {
    if (!roomId || unitsCount === 0 || loaded?.roomId !== roomId) return [];
    return fullyBookedNights(loaded.ranges, unitsCount).sort();
  }, [roomId, unitsCount, loaded]);

  // «Сегодня» и горизонт — по времени отеля: у гостя в другом поясе своё «сегодня» может отличаться
  const rules: StayCalendarRules = useMemo(() => {
    const { notBefore, notAfter } = bookingWindow();
    return { notBefore, notAfter, maxNights: MAX_STAY_NIGHTS, blockedNights: fullNights };
  }, [fullNights]);

  // Выбранный диапазон задевает занятую ночь — свободные даты той же длины для этой же
  // категории (сценарий В). Пока гость выбирает выезд, длины ещё нет — вариантов тоже
  const blockedInRange =
    checkIn && checkOut ? nightsOf(checkIn, checkOut).some((night) => fullNights.includes(night)) : false;

  return (
    <StayCalendar rules={rules} checkIn={checkIn} checkOut={checkOut} onChange={onChange}>
      {blockedInRange && roomId && onSuggestedPick && (
        <RoomNearestDates roomId={roomId} title="calendar" onPick={onSuggestedPick} className="px-4 pb-4" />
      )}
    </StayCalendar>
  );
}
