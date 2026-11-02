"use client";

import { ru } from "date-fns/locale";
import { useState, useSyncExternalStore, type ReactNode } from "react";
import { DayPicker, labelDayButton, type DateRange as PickerRange } from "react-day-picker";
import "react-day-picker/style.css";
import { siteConfig } from "@/config/site.config";
import {
  formatDateLong,
  formatPeriod,
  formatNightLabel,
  nightsLabel,
} from "@/components/booking/formatting";
import { nightsOf } from "@/lib/availability";
import { nightsBetween } from "@/lib/pricing";
import {
  checkOutLimit,
  isDayDisabled,
  navigableMonths,
  nextSelection,
  stayStage,
  type StayCalendarRules,
  type StayStage,
} from "@/lib/stayCalendar";

/**
 * Эти два перевода намеренно идут по ЛОКАЛЬНОМУ времени браузера, в отличие от всего
 * остального в проекте. DayPicker работает с `Date` как с «календарным днём в поясе
 * браузера»: день, по которому гость щёлкнул, приходит сюда локальной полуночью, и день,
 * который мы просим подсветить или заблокировать, он тоже сопоставляет локально. Перевод
 * этих дат в пояс отеля сдвинул бы выбор на сутки — то есть сломал бы именно то, что чинится
 * в остальном коде. Пояс отеля попадает сюда только через `rules` (`notBefore` — «сегодня»
 * отеля): там он определяет, КАКАЯ дата считается сегодняшней, а не как она превращается в `Date`.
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

/** Первый день месяца как `Date` по «ГГГГ-ММ» */
function monthStart(value: string): Date {
  return new Date(`${value.slice(0, 7)}-01T00:00:00`);
}

/** Первый и последний день показанных месяцев (включительно), «ГГГГ-ММ-ДД»: дней соседних месяцев в сетке нет */
function visibleRange(month: Date, months: number): { first: string; last: string } {
  const first = new Date(month.getFullYear(), month.getMonth(), 1);
  const last = new Date(month.getFullYear(), month.getMonth() + months, 0);
  return { first: toISODate(first), last: toISODate(last) };
}

/** Подписка на ширину окна: на сервере и до гидрации — узкий вариант (один месяц) */
function useWideScreen(minWidth: number): boolean {
  return useSyncExternalStore(
    (notify) => {
      const query = window.matchMedia(`(min-width: ${minWidth}px)`);
      query.addEventListener("change", notify);
      return () => query.removeEventListener("change", notify);
    },
    () => window.matchMedia(`(min-width: ${minWidth}px)`).matches,
    () => false
  );
}

/** Дата с годом: границы окна бронирования лежат в других годах, и без года фраза двусмысленна */
function formatDateWithYear(value: string): string {
  return `${formatDateLong(value)} ${value.slice(0, 4)}`;
}

const STEPS: Exclude<StayStage, "done">[] = ["checkIn", "checkOut"];

interface Props {
  rules: StayCalendarRules;
  checkIn: string | null;
  checkOut: string | null;
  onChange: (checkIn: string | null, checkOut: string | null) => void;
  /**
   * С какой ширины окна показывать два месяца рядом, px. Календарь, который стоит в узкой
   * колонке (в админке рядом с боковым меню), просит больше, чем гостевой во всплывающем окне.
   */
  twoMonthsFrom?: number;
  /** Число месяцев задано снаружи (по ширине колонки, а не окна) — `twoMonthsFrom` не учитывается */
  months?: 1 | 2;
  /** Размер клетки, px, если колонка уже, чем нужно сетке (по умолчанию — из globals.css) */
  cellSize?: number;
  /** Вид карточки: во всплывающем окне — своя, во вложенном месте формы — с рамкой вместо тени */
  cardClassName?: string;
  /** Под полосой состояния — например, предложенные свободные даты */
  children?: ReactNode;
  /**
   * Вид для панели «Даты и гости» страницы заявки: без карточки и полосы состояния, над сеткой — свои стрелки и
   * живая подсказка, «сегодня» по часам отеля (`rules.notBefore`). Правила выбора те же.
   */
  panel?: { hint: ReactNode; stacked: boolean };
}

/**
 * Общий календарь выбора периода проживания (задача 11, этап 3) для гостевых форм и формы заявки в
 * админке. Показывает правила `lib/stayCalendar.ts`, сам их не придумывает и ничего не знает ни о
 * сервере, ни о форме: даты приходят и уходят через `checkIn` / `checkOut` / `onChange`.
 *
 *  — два месяца рядом на широком окне, один на узком;
 *  — листать можно только внутри окна бронирования, прошедшие дни и дни за пределами срока
 *    проживания и горизонта недоступны ещё до щелчка;
 *  — под сеткой полоса «Заезд → Выезд → Готово» и подпись текущего шага;
 *  — занятые ночи категории (`rules.blockedNights`) зачёркнуты, пометка «Занято» — под сеткой.
 */
export function StayCalendar({
  rules,
  checkIn,
  checkOut,
  onChange,
  twoMonthsFrom = 768,
  months: forcedMonths,
  cellSize,
  cardClassName = "bg-card shadow-sm",
  children,
  panel,
}: Props) {
  const wide = useWideScreen(twoMonthsFrom);
  const months = forcedMonths ?? (wide ? 2 : 1);
  const bounds = navigableMonths(rules);
  const texts = siteConfig.booking.calendar;
  const bookedTexts = siteConfig.booking.unavailable.calendar;

  // Показанный месяц. Открывается на месяце выбранных дат, а не на текущем: по ссылке с датами
  // через два месяца гость иначе видел бы пустой сегодняшний месяц. Календарь монтируется при
  // каждом открытии. Сохраняется тот, что выбрал пользователь, но не выходит за границы окна.
  const [shown, setShown] = useState(() => monthStart(checkIn ?? checkOut ?? rules.notBefore));

  // Первый показанный месяц — не позже предпоследнего из окна, когда месяцев два: иначе второй
  // уехал бы за последний допустимый выезд
  const lastFirstMonth = new Date(
    monthStart(bounds.last).getFullYear(),
    monthStart(bounds.last).getMonth() - (months - 1),
    1
  );
  const firstMonth = monthStart(bounds.first);
  const month = new Date(
    Math.min(Math.max(shown.getTime(), firstMonth.getTime()), Math.max(lastFirstMonth.getTime(), firstMonth.getTime()))
  );

  const selection = { checkIn, checkOut };
  const stage = stayStage(selection);
  const fixed = Boolean(rules.fixedCheckIn && checkIn);

  function handleSelect(_range: PickerRange | undefined, trigger: Date) {
    const next = nextSelection(rules, selection, toISODate(trigger));
    if (next) onChange(next.checkIn, next.checkOut);
  }

  // Что мешает выехать позже: занятая ночь, срок проживания или горизонт
  const limit = stage === "checkOut" && checkIn ? checkOutLimit(rules, checkIn) : null;
  const blockedInRange =
    checkIn && checkOut
      ? (nightsOf(checkIn, checkOut).find((night) => rules.blockedNights?.includes(night)) ?? null)
      : null;

  // Срок и горизонт объясняем, только когда гость до них дошёл: среди показанных дней уже есть
  // недоступный из-за предела. Занятую ночь объясняем всегда — она меняет, куда можно выехать.
  const visible = visibleRange(month, months);
  const reachesLimit = limit !== null && visible.last > limit.date;

  let hint: string | null = null;
  if (limit?.reason === "blocked") {
    hint = bookedTexts.checkOutLimit({ nightLabel: formatNightLabel(limit.date), dateLabel: formatDateLong(limit.date) });
  } else if (limit?.reason === "maxNights" && reachesLimit) {
    hint = texts.limitMaxNights({
      dateLabel: formatDateWithYear(limit.date),
      nightsLabel: nightsLabel(rules.maxNights),
    });
  } else if (limit?.reason === "horizon" && reachesLimit) {
    hint = texts.limitHorizon({ dateLabel: formatDateWithYear(limit.date) });
  } else if (blockedInRange) {
    hint = bookedTexts.rangeBlocked({ nightLabel: formatNightLabel(blockedInRange) });
  }

  let caption: string;
  if (stage === "checkIn" || !checkIn) {
    caption = texts.stageCheckIn;
  } else if (stage === "checkOut" || !checkOut) {
    const checkInLabel = formatDateLong(checkIn);
    caption = fixed ? texts.stageCheckOutFixed({ checkInLabel }) : texts.stageCheckOut({ checkInLabel });
  } else {
    caption = texts.stageDone({
      datesLabel: formatPeriod(checkIn, checkOut),
      nightsLabel: nightsLabel(nightsBetween(checkIn, checkOut)),
    });
  }

  /* Занятые дни отличаются от прошедших: зачёркнуты и не приглушены (стиль .rdp-booked в
     globals.css). Иначе до выбора заезда гость не понял бы, почему дату нельзя выбрать.
     Когда выбран заезд, день первой занятой ночи — законный выезд, и зачёркнутым он не
     показывается. */
  const firstBlockedAfterCheckIn = limit?.reason === "blocked" ? limit.date : null;
  const bookedDays = (rules.blockedNights ?? []).filter((night) => night !== firstBlockedAfterCheckIn);
  const bookedOnScreen = bookedDays.some((night) => night >= visible.first && night <= visible.last);

  const selected: PickerRange | undefined =
    checkIn || checkOut
      ? {
          from: checkIn ? toDate(checkIn) : undefined,
          to: checkOut ? toDate(checkOut) : undefined,
        }
      : undefined;

  if (panel) {
    const shift = (delta: number) => setShown(new Date(month.getFullYear(), month.getMonth() + delta, 1));
    // Не `disabled`: кнопка под фокусом стала бы недоступной, и фокус упал бы в начало страницы
    const atFirstMonth = month.getTime() <= firstMonth.getTime();
    const atLastMonth = month.getTime() >= Math.max(lastFirstMonth.getTime(), firstMonth.getTime());
    const navClass =
      "flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-black/12 bg-card text-accent-deep transition " +
      "hover:bg-accent-soft/50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent aria-disabled:cursor-default aria-disabled:opacity-35 aria-disabled:hover:bg-card";
    return (
      <div className="stay-panel-calendar" data-stacked={panel.stacked}>
        {/* Заголовок колонки календаря, на одной линии с «Кто едет»: постоянная высота, смена текста не двигает сетку */}
        <div role="status" className="mb-2 min-h-6 text-[17px] font-bold leading-snug">
          {panel.hint}
        </div>
        {/* Стрелки в строке названий месяцев: слева от первого, справа от последнего */}
        <div className="relative">
          <button type="button" aria-label={texts.previousMonth} aria-disabled={atFirstMonth} onClick={() => !atFirstMonth && shift(-1)} className={`absolute left-0 top-0 z-[1] ${navClass}`}>
            <svg aria-hidden viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M15 6l-6 6 6 6" />
            </svg>
          </button>
          <button type="button" aria-label={texts.nextMonth} aria-disabled={atLastMonth} onClick={() => !atLastMonth && shift(1)} className={`absolute right-0 top-0 z-[1] ${navClass}`}>
            <svg aria-hidden viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M9 6l6 6-6 6" />
            </svg>
          </button>
        <DayPicker
          mode="range"
          locale={ru}
          today={toDate(rules.notBefore)}
          style={cellSize ? ({ "--ns-cal-cell": `${cellSize}px` } as React.CSSProperties) : undefined}
          selected={selected}
          onSelect={handleSelect}
          disabled={(date) => isDayDisabled(rules, selection, toISODate(date))}
          month={month}
          onMonthChange={setShown}
          startMonth={firstMonth}
          endMonth={monthStart(bounds.last)}
          numberOfMonths={months}
          hideNavigation
          modifiers={{ booked: bookedDays.map(toDate) }}
          modifiersClassNames={{ booked: "rdp-booked" }}
          labels={{
            labelDayButton: (date, modifiers, options, dateLib) => {
              let dayLabel = dateLib?.format(date, "PPPP") ?? labelDayButton(date, {}, options, dateLib);
              if (modifiers.today) dayLabel = `${texts.todayPrefix}, ${dayLabel}`;
              if (modifiers.selected) dayLabel = `${dayLabel}, ${texts.selectedSuffix}`;
              return dayLabel;
            },
          }}
        />
        </div>
        {hint && <p className="mt-2 text-sm text-foreground/80">{hint}</p>}
      </div>
    );
  }

  // «Готово» отдельным шагом нет: у готового выбора заполнены оба
  const currentStep = stage === "done" ? STEPS.length : STEPS.indexOf(stage);

  return (
    <div className="w-max max-w-full">
      {/* Карточка — сетка, пометка «Занято» и полоса состояния вместе */}
      <div className={`rounded-2xl p-4 ${cardClassName}`}>
        <DayPicker
          mode="range"
          locale={ru}
          style={cellSize ? ({ "--ns-cal-cell": `${cellSize}px` } as React.CSSProperties) : undefined}
          selected={selected}
          onSelect={handleSelect}
          disabled={(date) => isDayDisabled(rules, selection, toISODate(date))}
          month={month}
          onMonthChange={setShown}
          startMonth={firstMonth}
          endMonth={monthStart(bounds.last)}
          numberOfMonths={months}
          navLayout="around"
          modifiers={{ booked: bookedDays.map(toDate) }}
          modifiersClassNames={{ booked: "rdp-booked" }}
          labels={{
            labelPrevious: () => texts.previousMonth,
            labelNext: () => texts.nextMonth,
            labelDayButton: (date, modifiers, options, dateLib) => {
              // Библиотечная подпись добавляет английские «Today» и «selected» — своя, русская
              let dayLabel = dateLib?.format(date, "PPPP") ?? labelDayButton(date, {}, options, dateLib);
              if (modifiers.today) dayLabel = `${texts.todayPrefix}, ${dayLabel}`;
              if (modifiers.selected) dayLabel = `${dayLabel}, ${texts.selectedSuffix}`;
              return modifiers.booked ? bookedTexts.bookedDayLabel({ dayLabel }) : dayLabel;
            },
          }}
          // В месяце только его дни; пустые клетки держат выравнивание недель. Строк столько,
          // сколько недель в месяце (4–6): высоту пары задаёт более высокий месяц.
        />
        {/* Если у категории есть занятые дни вообще, место под пометку занято всегда — в месяце
            без них она скрыта, но карточка не меняет высоту при перелистывании. `invisible`
            убирает пометку и из дерева доступности. */}
        {bookedDays.length > 0 && (
          <p className={`mt-3 flex items-center gap-2 text-sm text-foreground/80 ${bookedOnScreen ? "" : "invisible"}`}>
            <span aria-hidden className="booked-legend-sample" />
            {bookedTexts.bookedLegend}
          </p>
        )}
        {/* Полоса состояния: Заезд → Выезд → Готово. Пройденный шаг закрашен, текущий — светлее. */}
        <div className="mt-3 flex flex-col gap-1.5 border-t border-black/5 pt-3">
          <ol className="grid grid-cols-2 gap-1.5">
            {STEPS.map((step, index) => {
              const passed = index < currentStep || (index === 0 && fixed);
              const current = index === currentStep;
              return (
                <li key={step} aria-current={current ? "step" : undefined} className="flex flex-col gap-1">
                  <span
                    aria-hidden
                    className={`h-1 rounded-full ${passed ? "bg-accent" : current ? "bg-accent/40" : "bg-black/10"}`}
                  />
                  <span className={`text-xs ${current ? "font-semibold text-foreground" : "text-foreground/70"}`}>
                    {texts.stepNames[step]}
                  </span>
                </li>
              );
            })}
          </ol>
          {/* Область объявлений есть всегда — скринридер зачитывает подпись и подсказку, когда они меняются */}
          <div role="status" className="text-sm leading-snug">
            <p className="font-medium">{caption}</p>
            {hint && <p className="mt-1 text-foreground/80">{hint}</p>}
          </div>
        </div>
      </div>
      {children}
    </div>
  );
}
