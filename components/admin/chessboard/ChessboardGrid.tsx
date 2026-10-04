import Link from "next/link";
import { formatDate, formatDateRange, formatPeriod } from "@/components/booking/formatting";
import { STATUS_STYLES } from "@/components/admin/StatusBadge";
import { formatTimestamp } from "@/components/admin/bookings/bookingFormat";
import { addDay } from "@/lib/availability";
import { STATUS_LABELS } from "@/lib/bookingLifecycle";
import type { ChessboardBar, ChessboardRoomType } from "@/lib/chessboard";

const WEEKDAYS = ["вс", "пн", "вт", "ср", "чт", "пт", "сб"];
const MONTHS = ["январь", "февраль", "март", "апрель", "май", "июнь", "июль", "август", "сентябрь", "октябрь", "ноябрь", "декабрь"];
const MONTHS_SHORT = ["янв", "фев", "мар", "апр", "май", "июн", "июл", "авг", "сен", "окт", "ноя", "дек"];

/** Первая колонка: на телефоне уже, чтобы в экран помещалось больше дней */
const FIRST_COLUMN_MOBILE_REM = 6;
const MIN_DAY_PX = 44;

/** Подписи колонок — из календарной даты, мимо любых поясов (см. components/booking/formatting.ts) */
function dayInfo(isoDate: string) {
  const date = new Date(`${isoDate}T00:00:00Z`);
  const weekday = date.getUTCDay();
  return {
    day: date.getUTCDate(),
    weekday: WEEKDAYS[weekday],
    weekend: weekday === 0 || weekday === 6,
  };
}

/** Фон колонки: сегодня выделено акцентом, выходные — лёгким тоном */
function columnTone(isoDate: string, today: string): string {
  if (isoDate === today) return "bg-accent-soft/50";
  return dayInfo(isoDate).weekend ? "bg-black/[0.025]" : "";
}

/**
 * Граница между месяцами — по всей высоте сетки, слева от первого дня месяца. Чуть темнее
 * сетки дней: видна на стыке, но не спорит с полосами броней.
 */
const MONTH_EDGE = "border-l border-black/15";

function monthEdge(isoDate: string, days: string[]): string {
  return isoDate !== days[0] && isoDate.endsWith("-01") ? MONTH_EDGE : "";
}

/** Пустая клетка дорожки: обычная линия сетки или граница месяца */
function laneCellBorder(isoDate: string, days: string[]): string {
  return monthEdge(isoDate, days) || "border-l border-black/5";
}

interface MonthSegment {
  /** ГГГГ-ММ — ключ и признак месяца */
  key: string;
  /** Сколько видимых дней периода приходится на месяц */
  length: number;
  /** Подпись в строке месяцев и полное название для скринридера */
  label: string;
  fullLabel: string;
}

/**
 * Месяцы видимого периода подряд — для строки над числами. Год пишется, только когда без него
 * легко ошибиться: период переходит через Новый год или весь лежит не в текущем году.
 * Месяцу в один день достаётся короткое «дек» — полное название в колонку 44 px не влезает.
 */
function monthSegments(days: string[], today: string): MonthSegment[] {
  const showYear = days[0].slice(0, 4) !== days[days.length - 1].slice(0, 4) || days[0].slice(0, 4) !== today.slice(0, 4);
  const segments: MonthSegment[] = [];
  for (const day of days) {
    const key = day.slice(0, 7);
    const last = segments[segments.length - 1];
    if (last?.key === key) {
      last.length += 1;
    } else {
      segments.push({ key, length: 1, label: "", fullLabel: "" });
    }
  }
  for (const segment of segments) {
    const year = segment.key.slice(0, 4);
    const month = Number(segment.key.slice(5, 7)) - 1;
    segment.fullLabel = `${MONTHS[month]} ${year}`;
    segment.label =
      segment.length === 1 ? MONTHS_SHORT[month] : showYear && segment.length >= 3 ? segment.fullLabel : MONTHS[month];
  }
  return segments;
}

/** Первая колонка закреплена при прокрутке вбок; фон задаёт каждая строка — он должен быть непрозрачным */
const stickyCell = "sticky left-0 z-10 text-left border-r border-black/10";

/**
 * Вид полосы просроченной заявки — светлее, с пунктирной рамкой. Экспортируется ради
 * легенды над шахматкой: образец в легенде обязан выглядеть ровно как полоса в сетке.
 */
export const EXPIRED_HOLD_STYLE = "bg-amber-50 text-amber-900 border border-dashed border-amber-500";

function barTone(bar: ChessboardBar): string {
  return bar.holdExpired ? EXPIRED_HOLD_STYLE : STATUS_STYLES[bar.booking.status];
}

/**
 * Положение полосы в видимых днях: индексы колонок [start, end) и продолжается ли бронь
 * за краями периода. afterLast — день после последней колонки.
 */
function barSpan(bar: ChessboardBar, days: string[], afterLast: string) {
  const continuesLeft = bar.start < days[0];
  const continuesRight = bar.end > afterLast;
  return {
    start: continuesLeft ? 0 : days.indexOf(bar.start),
    end: bar.end >= afterLast ? days.length : days.indexOf(bar.end),
    continuesLeft,
    continuesRight,
  };
}

function BarCell({ bar, days, afterLast, today }: { bar: ChessboardBar; days: string[]; afterLast: string; today: string }) {
  const { booking } = bar;
  const span = barSpan(bar, days, afterLast);
  // Заявка с истёкшим сроком удержания номер уже не держит, но из сетки не исчезает.
  // Отличается не цветом (статус тот же), а пунктиром и значком: цвет не может быть
  // единственным носителем смысла, а пунктир читается как «место не закреплено».
  // У действующей заявки — до какого момента она держит номер: продлённый срок (задача 6)
  // виден здесь сразу, без захода в карточку
  const holdNote = bar.holdExpired
    ? ", срок удержания истёк, номер не держит"
    : booking.status === "pending" && booking.holdUntil
      ? `, держит номер до ${formatTimestamp(booking.holdUntil)}`
      : "";
  // «Заявка №41 · номер 2 из 3» — только у заявки из нескольких номеров (задача 11, этап 2)
  const roomsNote =
    bar.roomPosition.total > 1 ? `, заявка №${booking.requestId} · номер ${bar.roomPosition.index} из ${bar.roomPosition.total}` : "";
  // Бронь, уходящая за край периода, не скругляется с этой стороны
  const radius =
    span.continuesLeft && span.continuesRight
      ? ""
      : span.continuesLeft
        ? "rounded-r-lg"
        : span.continuesRight
          ? "rounded-l-lg"
          : "rounded-lg";

  return (
    <td colSpan={span.end - span.start} className={`p-0.5 ${monthEdge(days[span.start], days)} ${columnTone(days[span.start], today)}`}>
      <Link
        href={`/admin/bookings/${booking.id}`}
        title={`${booking.guestName} · ${formatDateRange(booking.checkIn, booking.checkOut)} · ${STATUS_LABELS[booking.status]}${holdNote}${roomsNote}`}
        className={`flex h-9 items-center gap-1 px-2 text-xs font-medium hover:brightness-95 focus-visible:outline-2 focus-visible:outline-accent ${barTone(bar)} ${radius}`}
      >
        {span.continuesLeft && <span aria-hidden="true">‹</span>}
        {bar.holdExpired && <span aria-hidden="true">⌛</span>}
        <span className="truncate">{booking.guestName}</span>
        <span className="sr-only">
          , {formatDate(booking.checkIn)} — {formatDate(booking.checkOut)}, {STATUS_LABELS[booking.status]}
          {holdNote}
          {roomsNote}
        </span>
        {span.continuesRight && (
          <span aria-hidden="true" className="ml-auto">
            ›
          </span>
        )}
      </Link>
    </td>
  );
}

function LaneRow({
  label,
  srLabel,
  bars,
  days,
  today,
  tone = "",
}: {
  label: string;
  srLabel: string;
  bars: ChessboardBar[];
  days: string[];
  today: string;
  tone?: string;
}) {
  const afterLast = addDay(days[days.length - 1]);
  const cells: React.ReactNode[] = [];
  let cursor = 0;

  // Дорожка отсортирована и без пересечений: пустые дни до полосы, полоса, дальше
  for (const bar of bars) {
    const span = barSpan(bar, days, afterLast);
    for (; cursor < span.start; cursor++) {
      cells.push(<td key={days[cursor]} className={`h-10 ${laneCellBorder(days[cursor], days)} ${columnTone(days[cursor], today)}`} />);
    }
    cells.push(<BarCell key={`b${bar.booking.id}`} bar={bar} days={days} afterLast={afterLast} today={today} />);
    cursor = span.end;
  }
  for (; cursor < days.length; cursor++) {
    cells.push(<td key={days[cursor]} className={`h-10 ${laneCellBorder(days[cursor], days)} ${columnTone(days[cursor], today)}`} />);
  }

  return (
    <tr className={`border-t border-black/5 ${tone}`}>
      <th scope="row" className={`${stickyCell} px-3 text-xs font-normal ${tone || "bg-card"}`}>
        <span aria-hidden="true">{label}</span>
        <span className="sr-only">{srLabel}</span>
      </th>
      {cells}
    </tr>
  );
}

/**
 * Сетка шахматки: строки — места внутри типа номера, колонки — дни. Настоящая таблица:
 * бронь — ячейка на несколько дней (colSpan), поэтому скринридер читает «место, гость, даты».
 */
export function ChessboardGrid({
  types,
  days,
  today,
}: {
  types: ChessboardRoomType[];
  days: string[];
  today: string;
}) {
  return (
    // relative обязателен: подписи sr-only позиционируются абсолютно, и без него подписи из дальних
    // колонок вылезают из-под прокрутки и растягивают всю страницу по горизонтали
    <div className="relative overflow-x-auto rounded-2xl bg-card shadow-sm">
      <table
        className="w-full table-fixed border-collapse text-sm"
        style={{ minWidth: `calc(${FIRST_COLUMN_MOBILE_REM}rem + ${days.length * MIN_DAY_PX}px)` }}
      >
        <caption className="sr-only">
          Занятость номеров: {formatPeriod(days[0], days[days.length - 1])}
        </caption>
        <colgroup>
          <col className="w-24 md:w-38" />
          {days.map((day) => (
            <col key={day} />
          ))}
        </colgroup>
        <thead>
          {/* Строка месяцев: название на всю ширину месяца. При прокрутке вбок название
              прилипает к правому краю первой колонки (sticky внутри своей ячейки) и уходит
              вместе с последним днём месяца — видно, какой месяц сейчас на экране */}
          <tr>
            <th scope="col" rowSpan={2} className={`${stickyCell} bg-card px-3 py-2 text-xs font-medium`}>
              <span className="opacity-60">Номер</span>
            </th>
            {monthSegments(days, today).map((segment, index) => (
              <th
                key={segment.key}
                scope="col"
                colSpan={segment.length}
                className={`px-2 pt-2 pb-0.5 text-left text-xs font-medium whitespace-nowrap ${index > 0 ? MONTH_EDGE : ""}`}
              >
                {/* left = ширина первой колонки (w-24 / md:w-38) + отступ ячейки px-2 */}
                <span aria-hidden="true" className="sticky left-26 md:left-40 inline-block opacity-70">
                  {segment.label}
                </span>
                <span className="sr-only">{segment.fullLabel}</span>
              </th>
            ))}
          </tr>
          <tr>
            {days.map((day) => {
              const info = dayInfo(day);
              const isToday = day === today;
              return (
                <th
                  key={day}
                  scope="col"
                  aria-current={isToday ? "date" : undefined}
                  className={`px-0.5 pt-1 pb-2 text-center text-xs font-normal leading-tight ${monthEdge(day, days)} ${columnTone(day, today)}`}
                >
                  <span className={`block ${isToday ? "text-accent font-semibold" : "opacity-60"}`}>
                    {isToday ? "сегодня" : info.weekday}
                  </span>
                  <span className={`block text-sm ${isToday ? "text-accent font-semibold" : ""}`}>{info.day}</span>
                </th>
              );
            })}
          </tr>
        </thead>

        {types.map(({ room, lanes, overflow, occupied }) => (
          <tbody key={room.id}>
            <tr className="border-t border-black/10 bg-accent-soft/30">
              <th scope="rowgroup" className={`${stickyCell} bg-[color-mix(in_oklab,var(--accent-soft)_30%,var(--card))] px-2 md:px-3 py-2`}>
                <span className="block text-xs md:text-sm font-semibold break-words">{room.name}</span>
                <span className="hidden md:block text-xs font-normal opacity-60">свободно по дням</span>
              </th>
              {days.map((day, index) => {
                const free = Math.max(0, room.unitsCount - occupied[index]);
                return (
                  <td key={day} className={`text-center text-xs tabular-nums ${monthEdge(day, days)} ${columnTone(day, today)}`}>
                    <span className={free === 0 ? "font-semibold text-red-700" : "opacity-70"}>{free}</span>
                    <span className="sr-only"> из {room.unitsCount} свободно</span>
                  </td>
                );
              })}
            </tr>

            {lanes.map((bars, index) => (
              <LaneRow
                key={`lane-${index}`}
                label={String(index + 1)}
                srLabel={`${room.name}, место ${index + 1}`}
                bars={bars}
                days={days}
                today={today}
              />
            ))}

            {overflow.map((bars, index) => (
              <LaneRow
                key={`overflow-${index}`}
                label="Сверх мест"
                srLabel={`${room.name}: брони сверх количества номеров`}
                bars={bars}
                days={days}
                today={today}
                tone="bg-red-50 text-red-800"
              />
            ))}
          </tbody>
        ))}
      </table>
    </div>
  );
}
