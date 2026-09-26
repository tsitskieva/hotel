"use client";

import { ru } from "date-fns/locale";
import { useEffect, useMemo, useState } from "react";
import { DayPicker, labelDayButton, type DateRange as PickerRange } from "react-day-picker";
import "react-day-picker/style.css";
import { siteConfig } from "@/config/site.config";
import { useCatalog } from "@/components/catalog/CatalogProvider";
import { formatDateLong, formatNightLabel } from "@/components/booking/formatting";
import { RoomNearestDates } from "@/components/booking/NearestDates";
import { fullyBookedNights, nightsOf } from "@/lib/availability";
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

/**
 * Первый и последний день сетки показанного месяца (включительно), «ГГГГ-ММ-ДД». Сетка всегда
 * шесть недель (`fixedWeeks`), поэтому это ровно 42 дня: дни соседних месяцев в неё входят.
 */
function visibleRange(month: Date): { first: string; last: string } {
  const weekStartsOn = ru.options?.weekStartsOn ?? 1;
  const monthStart = new Date(month.getFullYear(), month.getMonth(), 1);
  const lead = (monthStart.getDay() - weekStartsOn + 7) % 7;
  const first = new Date(monthStart.getFullYear(), monthStart.getMonth(), 1 - lead);
  const last = new Date(first.getFullYear(), first.getMonth(), first.getDate() + 41);
  return { first: toISODate(first), last: toISODate(last) };
}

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
 * Выбор диапазона — своими правилами, а не встроенными правилами DayPicker: у отеля день и
 * ночь — разные вещи. Занятая ночь 6→7 декабря запрещает ЗАЕЗД 6-го, но не ВЫЕЗД 6-го:
 * гость, выезжающий 6-го, эту ночь не занимает. Встроенный список недоступных дней одинаков
 * для заезда и выезда, поэтому недоступность считается здесь и зависит от того, что гость
 * сейчас выбирает:
 *
 *  — выбирает заезд: недоступны прошлое и дни, с которых начинается занятая ночь;
 *  — заезд выбран, выбирает выезд: день первой занятой ночи после заезда доступен как
 *    выезд, все дни после него — нет. Под календарём подсказка, до какой даты можно выехать.
 *
 * Клик раньше заезда или по уже выбранному диапазону начинает выбор заново: так диапазон не
 * может перешагнуть занятую ночь «назад», чего встроенное правило DayPicker не исключало.
 */
export function DateRangePicker({ roomId, checkIn, checkOut, onChange, onSuggestedPick }: Props) {
  const { rooms } = useCatalog();
  const [loaded, setLoaded] = useState<{ roomId: string; ranges: DateRange[] } | null>(null);
  // Показанный месяц — чтобы пометка «Занято» появлялась, только когда среди видимых дней есть занятые.
  // Открывается на месяце выбранных дат, а не на текущем: по ссылке с датами через два месяца
  // гость иначе видел бы пустой сегодняшний месяц. Календарь монтируется при каждом открытии.
  const [month, setMonth] = useState(() => toDate(checkIn ?? checkOut ?? hotelToday()));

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

  // Прошедшее — по времени отеля: у гостя в другом поясе своё «сегодня» может отличаться
  const today = hotelToday();
  const choosingCheckOut = Boolean(checkIn && !checkOut);
  const firstBlockedAfterCheckIn =
    choosingCheckOut && checkIn ? (fullNights.find((night) => night >= checkIn) ?? null) : null;
  const blockedInRange =
    checkIn && checkOut ? (nightsOf(checkIn, checkOut).find((night) => fullNights.includes(night)) ?? null) : null;

  function isDisabled(date: Date): boolean {
    const day = toISODate(date);
    if (day < today) return true;
    if (choosingCheckOut && checkIn && day > checkIn) {
      return firstBlockedAfterCheckIn !== null && day > firstBlockedAfterCheckIn;
    }
    return fullNights.includes(day);
  }

  function handleSelect(_range: PickerRange | undefined, trigger: Date) {
    const day = toISODate(trigger);
    if (!choosingCheckOut || !checkIn || day <= checkIn) {
      // Первый клик, клик по готовому диапазону или раньше заезда — новый заезд. Клик по самому
      // заезду оставляет его выбранным: выезда в тот же день не бывает.
      onChange(day, null);
      return;
    }
    // Дни за первой занятой ночью недоступны, но проверяем и здесь — тем же правилом, что сервер
    if (nightsOf(checkIn, day).some((night) => fullNights.includes(night))) return;
    onChange(checkIn, day);
  }

  /* Занятые дни отличаются от прошедших: зачёркнуты и не приглушены (стиль .rdp-booked в
     globals.css). Иначе до выбора заезда гость не понял бы, почему дату нельзя выбрать.
     Когда выбран заезд, день первой занятой ночи — законный выезд, и зачёркнутым он не
     показывается. */
  const bookedDays = fullNights.filter((night) => night !== firstBlockedAfterCheckIn);
  // Видимы и дни соседних месяцев: занятый день там зачёркнут так же, значит, и пометка нужна
  const visible = visibleRange(month);
  const bookedOnScreen = bookedDays.some((night) => night >= visible.first && night <= visible.last);

  const texts = siteConfig.booking.unavailable.calendar;
  const hint = firstBlockedAfterCheckIn
    ? texts.checkOutLimit({
        nightLabel: formatNightLabel(firstBlockedAfterCheckIn),
        dateLabel: formatDateLong(firstBlockedAfterCheckIn),
      })
    : blockedInRange
      ? texts.rangeBlocked({ nightLabel: formatNightLabel(blockedInRange) })
      : null;

  const selected: PickerRange | undefined =
    checkIn || checkOut
      ? {
          from: checkIn ? toDate(checkIn) : undefined,
          to: checkOut ? toDate(checkOut) : undefined,
        }
      : undefined;

  return (
    <div className="w-min">
      {/* Карточка — сетка и пометка «Занято» вместе: пометка внутри, по левому краю сетки */}
      <div className="rounded-2xl bg-card p-4 shadow-sm">
        <DayPicker
          mode="range"
          locale={ru}
          selected={selected}
          onSelect={handleSelect}
          disabled={isDisabled}
          month={month}
          onMonthChange={setMonth}
          modifiers={{ booked: bookedDays.map(toDate) }}
          modifiersClassNames={{ booked: "rdp-booked" }}
          labels={{
            labelDayButton: (date, modifiers, options, dateLib) => {
              const dayLabel = labelDayButton(date, modifiers, options, dateLib);
              return modifiers.booked ? texts.bookedDayLabel({ dayLabel }) : dayLabel;
            },
          }}
          numberOfMonths={1}
          // Соседние месяцы заполняют пустые клетки и выбираются как обычные дни; шесть строк
          // всегда — высота не меняется от месяца к месяцу. Выбор дня не листает месяц.
          showOutsideDays
          fixedWeeks
        />
        {/* Если у категории есть занятые дни вообще, место под пометку занято всегда — в месяце
            без них она скрыта, но карточка не меняет высоту при перелистывании. `invisible`
            убирает пометку и из дерева доступности. */}
        {bookedDays.length > 0 && (
          <p className={`mt-3 flex items-center gap-2 text-sm text-foreground/80 ${bookedOnScreen ? "" : "invisible"}`}>
            <span aria-hidden className="booked-legend-sample" />
            {texts.bookedLegend}
          </p>
        )}
      </div>
      {/* Область объявлений есть всегда — скринридер зачитывает подсказку, когда она появляется */}
      <p role="status" className={hint ? "px-4 pb-3 pt-1 text-sm leading-snug text-foreground/80" : "sr-only"}>
        {hint}
      </p>
      {/* Выбранный диапазон задевает занятую ночь — свободные даты той же длины для этой же
          категории (сценарий В). Пока гость выбирает выезд, длины ещё нет — вариантов тоже */}
      {blockedInRange && roomId && onSuggestedPick && (
        <RoomNearestDates roomId={roomId} title="calendar" onPick={onSuggestedPick} className="px-4 pb-4" />
      )}
    </div>
  );
}
