import Link from "next/link";
import { formatDate, formatDateRange } from "@/components/booking/formatting";
import { STATUS_STYLES } from "@/components/admin/StatusBadge";
import { formatTimestamp } from "@/components/admin/bookings/bookingFormat";
import { addDay } from "@/lib/availability";
import { STATUS_LABELS } from "@/lib/bookingLifecycle";
import type { ChessboardBar, ChessboardRoomType } from "@/lib/chessboard";

const WEEKDAYS = ["вс", "пн", "вт", "ср", "чт", "пт", "сб"];
const MONTHS = ["янв", "фев", "мар", "апр", "май", "июн", "июл", "авг", "сен", "окт", "ноя", "дек"];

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
    month: MONTHS[date.getUTCMonth()],
    weekend: weekday === 0 || weekday === 6,
  };
}

/** Фон колонки: сегодня выделено акцентом, выходные — лёгким тоном */
function columnTone(isoDate: string, today: string): string {
  if (isoDate === today) return "bg-accent-soft/50";
  return dayInfo(isoDate).weekend ? "bg-black/[0.025]" : "";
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
    <td colSpan={span.end - span.start} className={`p-0.5 ${columnTone(days[span.start], today)}`}>
      <Link
        href={`/admin/bookings/${booking.id}`}
        title={`${booking.guestName} · ${formatDateRange(booking.checkIn, booking.checkOut)} · ${STATUS_LABELS[booking.status]}${holdNote}`}
        className={`flex h-9 items-center gap-1 px-2 text-xs font-medium hover:brightness-95 focus-visible:outline-2 focus-visible:outline-accent ${barTone(bar)} ${radius}`}
      >
        {span.continuesLeft && <span aria-hidden="true">‹</span>}
        {bar.holdExpired && <span aria-hidden="true">⌛</span>}
        <span className="truncate">{booking.guestName}</span>
        <span className="sr-only">
          , {formatDate(booking.checkIn)} — {formatDate(booking.checkOut)}, {STATUS_LABELS[booking.status]}
          {holdNote}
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
      cells.push(<td key={days[cursor]} className={`h-10 border-l border-black/5 ${columnTone(days[cursor], today)}`} />);
    }
    cells.push(<BarCell key={`b${bar.booking.id}`} bar={bar} days={days} afterLast={afterLast} today={today} />);
    cursor = span.end;
  }
  for (; cursor < days.length; cursor++) {
    cells.push(<td key={days[cursor]} className={`h-10 border-l border-black/5 ${columnTone(days[cursor], today)}`} />);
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
          Занятость номеров с {formatDate(days[0])} по {formatDate(days[days.length - 1])}
        </caption>
        <colgroup>
          <col className="w-24 md:w-38" />
          {days.map((day) => (
            <col key={day} />
          ))}
        </colgroup>
        <thead>
          <tr>
            <th scope="col" className={`${stickyCell} bg-card px-3 py-2 text-xs font-medium opacity-60`}>
              Номер
            </th>
            {days.map((day, index) => {
              const info = dayInfo(day);
              const isToday = day === today;
              const showMonth = index === 0 || info.day === 1;
              return (
                <th
                  key={day}
                  scope="col"
                  aria-current={isToday ? "date" : undefined}
                  className={`px-0.5 py-2 text-center text-xs font-normal leading-tight ${columnTone(day, today)}`}
                >
                  <span className={`block ${isToday ? "text-accent font-semibold" : "opacity-60"}`}>
                    {isToday ? "сегодня" : info.weekday}
                  </span>
                  <span className={`block text-sm ${isToday ? "text-accent font-semibold" : ""}`}>{info.day}</span>
                  <span className={`block text-[10px] opacity-50 ${showMonth ? "" : "invisible"}`}>{info.month}</span>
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
                  <td key={day} className={`text-center text-xs tabular-nums ${columnTone(day, today)}`}>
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
