import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ChessboardGrid, EXPIRED_HOLD_STYLE } from "@/components/admin/chessboard/ChessboardGrid";
import {
  CHESSBOARD_PERIODS,
  ChessboardToolbar,
  type ChessboardPeriod,
  type ChessboardQuery,
} from "@/components/admin/chessboard/ChessboardToolbar";
import { NewBookingsBar } from "@/components/admin/live/NewBookingsBar";
import { STATUS_STYLES } from "@/components/admin/StatusBadge";
import { requireSession } from "@/lib/auth/requireSession";
import { addDay } from "@/lib/availability";
import { STATUS_LABELS } from "@/lib/bookingLifecycle";
import { CHESSBOARD_STATUSES, buildChessboard, chessboardDays } from "@/lib/chessboard";
import { hotelToday, shiftDays } from "@/lib/dates";
import { findBookingsInPeriod, latestPendingId } from "@/lib/db/bookings";
import { getRooms } from "@/lib/rooms";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Шахматка" };

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function first(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

export default async function ChessboardPage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const session = await requireSession();
  if (!session) {
    redirect("/admin/login");
  }

  // Один момент на весь рендер: и «сегодня», и сроки удержания заявок считаются от него
  const now = new Date();
  const today = hotelToday(now);
  // Вчерашний день слева — видно, кто выехал сегодня утром
  const defaults: ChessboardQuery = { from: shiftDays(today, -1), days: 14, room: "" };

  const allRooms = getRooms();
  const params = await searchParams;
  const rawFrom = first(params.from) ?? "";
  const rawDays = Number(first(params.days));
  const rawRoom = first(params.room) ?? "";
  const query: ChessboardQuery = {
    from: ISO_DATE.test(rawFrom) && shiftDays(rawFrom, 0) === rawFrom ? rawFrom : defaults.from,
    days: (CHESSBOARD_PERIODS as readonly number[]).includes(rawDays) ? (rawDays as ChessboardPeriod) : defaults.days,
    room: allRooms.some((r) => r.id === rawRoom) ? rawRoom : "",
  };

  const days = chessboardDays(query.from, query.days);
  const lastDay = days[days.length - 1];
  const rooms = query.room ? allRooms.filter((r) => r.id === query.room) : allRooms;
  const bookings = findBookingsInPeriod(query.from, addDay(lastDay), CHESSBOARD_STATUSES);
  const types = buildChessboard(rooms, bookings, days, now);
  const step = query.days === 30 ? 14 : 7;
  const hasOverflow = types.some((t) => t.overflow.length > 0);
  // Отправная точка для полосы «Появились новые заявки» (задача 7) — из данных, с которыми
  // отрисовалась именно эта страница.
  const baselineId = latestPendingId();

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-3xl font-semibold">Шахматка</h1>
        <Link
          href="/admin/bookings/new"
          className="rounded-xl bg-accent text-white px-5 py-2.5 text-sm font-medium hover:brightness-110 transition"
        >
          Новая бронь
        </Link>
      </div>

      <ChessboardToolbar
        rooms={allRooms}
        query={query}
        defaults={defaults}
        shiftedBack={shiftDays(query.from, -step)}
        shiftedForward={shiftDays(query.from, step)}
        lastDay={lastDay}
      />

      {hasOverflow && (
        <p role="status" className="rounded-xl bg-red-50 px-4 py-3 text-sm text-red-800">
          Есть брони сверх количества номеров — они в красных строках «Сверх мест». Перенесите их на другой
          тип номера или другие даты.
        </p>
      )}

      <NewBookingsBar baselineId={baselineId} />

      <ChessboardGrid types={types} days={days} today={today} />

      <div className="flex flex-col gap-2 text-xs">
        <ul className="flex flex-wrap gap-2" aria-label="Цвета статусов">
          {CHESSBOARD_STATUSES.map((status) => (
            <li key={status} className={`rounded-full px-3 py-1 font-medium ${STATUS_STYLES[status]}`}>
              {STATUS_LABELS[status]}
            </li>
          ))}
          {/* Не статус, а состояние заявки: срок удержания вышел, номер отпущен */}
          <li className={`rounded-full px-3 py-1 font-medium ${EXPIRED_HOLD_STYLE}`}>
            <span aria-hidden="true" className="mr-1">⌛</span>
            Новая заявка · срок вышел
          </li>
        </ul>
        <p className="opacity-60 max-w-3xl">
          Строки — места внутри типа номера, а не конкретные комнаты: брони не закреплены за номером, поэтому
          раскладка пересчитывается и гость может оказаться в соседней строке. Число под названием типа — сколько
          мест свободно в этот день. Заявка с истёкшим сроком удержания остаётся в сетке пунктиром, но номер
          больше не держит и в число занятых мест не входит — её нужно разобрать: подтвердить или отклонить.
        </p>
      </div>
    </div>
  );
}
