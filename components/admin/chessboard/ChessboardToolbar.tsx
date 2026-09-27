import Link from "next/link";
import { formatPeriod } from "@/components/booking/formatting";
import type { ResolvedRoom } from "@/types";

export const CHESSBOARD_PERIODS = [7, 14, 30] as const;
export type ChessboardPeriod = (typeof CHESSBOARD_PERIODS)[number];

export interface ChessboardQuery {
  from: string;
  days: ChessboardPeriod;
  room: string;
}

export function chessboardHref(query: ChessboardQuery, defaults: ChessboardQuery): string {
  const params = new URLSearchParams();
  if (query.from !== defaults.from) params.set("from", query.from);
  if (query.days !== defaults.days) params.set("days", String(query.days));
  if (query.room) params.set("room", query.room);
  const qs = params.toString();
  return qs ? `/admin/chessboard?${qs}` : "/admin/chessboard";
}

const segment = "rounded-lg px-3 py-1.5 text-sm transition whitespace-nowrap";
const segmentActive = "bg-accent-soft text-accent font-medium";
const segmentIdle = "hover:bg-accent-soft/60";
const navButton = "rounded-xl border border-black/10 px-3 py-2 text-sm hover:bg-accent-soft/60 transition whitespace-nowrap";

/**
 * Навигация шахматки — обычные ссылки: период и фильтр живут в URL, работают без JavaScript
 * и сохраняются кнопкой «назад».
 */
export function ChessboardToolbar({
  rooms,
  query,
  defaults,
  shiftedBack,
  shiftedForward,
  lastDay,
}: {
  rooms: ResolvedRoom[];
  query: ChessboardQuery;
  defaults: ChessboardQuery;
  shiftedBack: string;
  shiftedForward: string;
  lastDay: string;
}) {
  const href = (patch: Partial<ChessboardQuery>) => chessboardHref({ ...query, ...patch }, defaults);
  // Стрелки листают ровно на выбранный период: следующая страница начинается на день позже
  // последнего видимого, без перекрытия и без пропусков
  const step = query.days;

  return (
    <div className="bg-card rounded-2xl shadow-sm p-4 md:p-5 flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm font-medium" aria-live="polite">
          {formatPeriod(query.from, lastDay)}
        </p>
        <nav aria-label="Период шахматки" className="flex flex-wrap items-center gap-2">
          <Link href={href({ from: shiftedBack })} className={navButton}>
            ← {step} дн.
          </Link>
          <Link href={href({ from: defaults.from })} className={navButton} aria-current={query.from === defaults.from ? "true" : undefined}>
            Сегодня
          </Link>
          <Link href={href({ from: shiftedForward })} className={navButton}>
            {step} дн. →
          </Link>
        </nav>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-1" role="group" aria-label="Длина периода">
          {CHESSBOARD_PERIODS.map((days) => (
            <Link
              key={days}
              href={href({ days })}
              aria-current={query.days === days ? "true" : undefined}
              className={`${segment} ${query.days === days ? segmentActive : segmentIdle}`}
            >
              {days} дней
            </Link>
          ))}
        </div>
        {rooms.length > 1 && (
          <div className="flex flex-wrap gap-1" role="group" aria-label="Тип номера">
            <Link href={href({ room: "" })} aria-current={!query.room ? "true" : undefined} className={`${segment} ${!query.room ? segmentActive : segmentIdle}`}>
              Все номера
            </Link>
            {rooms.map((room) => (
              <Link
                key={room.id}
                href={href({ room: room.id })}
                aria-current={query.room === room.id ? "true" : undefined}
                className={`${segment} ${query.room === room.id ? segmentActive : segmentIdle}`}
              >
                {room.name}
              </Link>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
