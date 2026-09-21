import fs from "node:fs";
import { addDay, freeUnitsForStay, fullyBookedNights } from "@/lib/availability";
import { ACTIVE_STATUS_FILTER, BOOKINGS_PAGE_SIZE, parseBookingQuery } from "@/lib/bookingFilters";
import { BOOKING_STATUSES } from "@/lib/bookingLifecycle";
import { quoteStay } from "@/lib/bookingQuote";
import { CHESSBOARD_STATUSES, buildChessboard, chessboardDays } from "@/lib/chessboard";
import { toISODate } from "@/lib/dates";
import { db } from "@/lib/db";
import {
  findBookings,
  findBookingsInPeriod,
  getBookedRanges,
  getDashboardCounts,
  sumRevenue,
} from "@/lib/db/bookings";
import { findGuests } from "@/lib/db/guests";
import { getActiveRooms, getRooms } from "@/lib/rooms";
import type { BookingStatus } from "@/types";

/**
 * Снимок наблюдаемого поведения трёх понятий о статусах брони: «занимает номер»,
 * «в работе у администратора», «видна в шахматке». Нужен, чтобы правка этих понятий
 * доказуемо не меняла поведение: снимок снимается до и после и сравнивается построчно.
 *
 * Автотестов в проекте нет, поэтому это единственная машинная проверка. Запускать
 * оба раза на ОДНОЙ базе и с ОДНИМ --now, иначе диф покажет расхождения, которых нет:
 *
 *   DATABASE_PATH=/tmp/snap.db npm run db:seed -- --reset
 *   cp /tmp/snap.db /tmp/base.db
 *   NOW=$(date -Iseconds)
 *   cp /tmp/base.db /tmp/snap.db
 *   DATABASE_PATH=/tmp/snap.db npx tsx scripts/booking-concepts-snapshot.ts --now="$NOW" --out=before.json
 *   # правка
 *   cp /tmp/base.db /tmp/snap.db
 *   DATABASE_PATH=/tmp/snap.db npx tsx scripts/booking-concepts-snapshot.ts --now="$NOW" --out=after.json
 *   diff before.json after.json
 *
 * Перед снятием снимка в базу добавляется фикстура полностью занятых дат (см. applyFixture):
 * в демо-данных их нет, а без них проверка отказа на занятые даты пустая. Фикстура
 * детерминирована и одинакова в обоих прогонах; отключается флагом --no-fixture.
 *
 * Время передаётся моментом, а не датой: срок удержания заявки истекает внутри суток,
 * и проверять его придётся на конкретных моментах. Календарная дата выводится отсюда же.
 *
 * ВНИМАНИЕ, часовые пояса. Скрипт повторяет текущее поведение кода, а оно неоднородно:
 * «сегодня» считается по локальному времени сервера (toISODate → date-fns format),
 * а время создания заявки пишется в UTC (datetime('now') в SQLite). Это известный дефект
 * из реестра задач, и чинить его здесь нельзя — снимок обязан воспроизводить то, что есть.
 * Когда до часовых поясов дойдут руки, этот скрипт правится вместе с кодом: смысл --now
 * изменится, и снимки, снятые до правки, перестанут быть сравнимыми с новыми.
 */

function arg(name: string): string | undefined {
  const prefix = `--${name}=`;
  return process.argv.find((a) => a.startsWith(prefix))?.slice(prefix.length);
}

function flag(name: string): boolean {
  return process.argv.includes(`--${name}`);
}

const rawNow = arg("now");
const now = rawNow ? new Date(rawNow) : new Date();
if (Number.isNaN(now.getTime())) {
  console.error(`Не разобран --now=${rawNow}. Нужен ISO-момент, например 2026-09-21T14:30:00+03:00`);
  process.exit(2);
}
const today = toISODate(now);

/** Дата со смещением в днях от `today` — полдень UTC, чтобы переход на летнее время не сдвигал день */
function day(offset: number): string {
  const [y, m, d] = today.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + offset, 12)).toISOString().slice(0, 10);
}

/** Сортировка, чтобы порядок строк из SQL (без ORDER BY) не давал ложных расхождений */
function sorted<T>(values: T[], key: (value: T) => string): T[] {
  return [...values].sort((a, b) => (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0));
}

/**
 * Полностью занятых дат в демо-данных не бывает: сид пропускает бронь, для которой не хватает
 * номеров. Без них проверка «отказ при попытке заявки на занятые даты» ничего не проверяет —
 * поэтому даты за пределами сида (+32…+40) добиваются фикстурой.
 *
 * Пишется сырым INSERT мимо createBooking: тот проставил бы created_at через datetime('now'),
 * и два прогона разошлись бы. Здесь всё задано литералами — id, время, гость (NULL, чтобы
 * не менялась статистика гостей). created_at в 2000 году: строки списка сортируются
 * по created_at DESC, и фикстура должна лечь в хвост, а не перемешаться с демо-бронями.
 *
 * Состав намеренно разный: у первого типа номер занимают подтверждённые брони, у второго —
 * только новые заявки (именно их удержание станет срочным в следующей задаче), у третьего
 * одна подтверждённая бронь соседствует с отменёнными, неявкой и выехавшим — они номер
 * занимать не должны, и это обратный контроль: место обязано остаться свободным.
 */
function applyFixture(): { id: number; roomId: string; status: BookingStatus; checkIn: string }[] {
  const rooms = getActiveRooms();
  const plans: { room: number; status: BookingStatus; from: number; to: number; count: number }[] = [
    { room: 0, status: "confirmed", from: 32, to: 34, count: rooms[0]?.unitsCount ?? 0 },
    { room: 1, status: "pending", from: 35, to: 37, count: rooms[1]?.unitsCount ?? 0 },
    { room: 2, status: "confirmed", from: 38, to: 40, count: 1 },
    { room: 2, status: "cancelled", from: 38, to: 40, count: 1 },
    { room: 2, status: "no_show", from: 38, to: 40, count: 1 },
    { room: 2, status: "checked_out", from: 38, to: 40, count: 1 },
  ];

  const insert = db.prepare(
    `INSERT INTO bookings (id, room_id, check_in, check_out, guests, upsell_ids, guest_name,
       contact_type, contact, total_price, status, source, internal_note, guest_id, created_at)
     VALUES (@id, @roomId, @checkIn, @checkOut, 1, '[]', @guestName,
       'phone', '+7 900 000-90-01', 10000, @status, 'admin', 'фикстура снимка', NULL, '2000-01-01 00:00:00')`
  );

  const added: { id: number; roomId: string; status: BookingStatus; checkIn: string }[] = [];
  let id = 9001;

  db.transaction(() => {
    for (const plan of plans) {
      const room = rooms[plan.room];
      if (!room) continue;
      for (let n = 0; n < plan.count; n++) {
        const row = {
          id: id++,
          roomId: room.id,
          checkIn: day(plan.from),
          checkOut: day(plan.to),
          guestName: `Фикстура ${plan.status} ${n + 1}`,
          status: plan.status,
        };
        insert.run(row);
        added.push({ id: row.id, roomId: row.roomId, status: plan.status, checkIn: row.checkIn });
      }
    }
  })();

  return added;
}

const fixture = flag("no-fixture") ? [] : applyFixture();

// ── Понятие 1: занимает номер ──────────────────────────────────────────────────
// Периоды занятости, полностью занятые ночи и свободные места на каждую дату
// диапазона −30…+40 от «сегодня» — там демо-данные содержат брони всех шести статусов.

const occupancy = getRooms().map((room) => {
  const ranges = getBookedRanges(room.id);
  const stays = (nights: number) =>
    Object.fromEntries(
      Array.from({ length: 71 }, (_, i) => {
        const checkIn = day(i - 30);
        const checkOut = Array.from({ length: nights }).reduce<string>((d) => addDay(d), checkIn);
        return [checkIn, freeUnitsForStay(ranges, room.unitsCount, checkIn, checkOut)];
      })
    );

  return {
    roomId: room.id,
    unitsCount: room.unitsCount,
    isActive: room.isActive,
    bookedRanges: sorted(ranges, (r) => `${r.checkIn}|${r.checkOut}`),
    fullyBookedNights: [...fullyBookedNights(ranges, room.unitsCount)].sort(),
    freeUnitsOneNight: stays(1),
    freeUnitsThreeNights: stays(3),
  };
});

// Занятость с исключением брони (режим редактирования): бронь не конкурирует сама с собой
const occupancyExcluding = getRooms().flatMap((room) => {
  const ids = findBookings({ statuses: undefined }, { limit: 5, offset: 0 }).bookings.map((b) => b.id);
  return ids.map((excludeId) => ({
    roomId: room.id,
    excludeId,
    bookedRanges: sorted(getBookedRanges(room.id, excludeId), (r) => `${r.checkIn}|${r.checkOut}`),
  }));
});

// ── Понятие 2: в работе у администратора ───────────────────────────────────────
// Фильтр «В работе» и, для контроля, каждый одиночный статус.

function filterSnapshot(status: string) {
  const parsed = parseBookingQuery((key) => (key === "status" ? status : undefined));
  const result = findBookings(parsed.filters, { limit: BOOKINGS_PAGE_SIZE, offset: 0 });
  return {
    status,
    resolvedStatuses: parsed.filters.statuses ? [...parsed.filters.statuses] : null,
    values: parsed.values,
    total: result.total,
    bookingIds: result.bookings.map((b) => b.id),
    statusesInResult: [...new Set(result.bookings.map((b) => b.status))].sort(),
  };
}

const inProgressFilter = [
  filterSnapshot(ACTIVE_STATUS_FILTER),
  ...BOOKING_STATUSES.map((status) => filterSnapshot(status)),
  filterSnapshot(""),
  filterSnapshot("мусор"),
];

// ── Понятие 3: видна в шахматке ────────────────────────────────────────────────
// Периоды как на странице (от вчера, 14 дней) плюс сдвиги на восемь недель вокруг «сегодня».

const chessboard = [-29, -15, -1, 13, 27].map((offset) => {
  const from = day(offset);
  const days = chessboardDays(from, 14);
  const lastDay = days[days.length - 1];
  const bookings = findBookingsInPeriod(from, addDay(lastDay), CHESSBOARD_STATUSES);
  const types = buildChessboard(getRooms(), bookings, days);

  return {
    from,
    days: days.length,
    fetchedBookingIds: bookings.map((b) => b.id).sort((a, b) => a - b),
    types: types.map((type) => ({
      roomId: type.room.id,
      occupied: type.occupied,
      lanes: type.lanes.map((lane) =>
        lane.map((bar) => ({ id: bar.booking.id, status: bar.booking.status, start: bar.start, end: bar.end }))
      ),
      overflow: type.overflow.map((lane) =>
        lane.map((bar) => ({ id: bar.booking.id, status: bar.booking.status, start: bar.start, end: bar.end }))
      ),
    })),
  };
});

// ── Дашборд ────────────────────────────────────────────────────────────────────
// Счётчики и расчёт «Свободно номеров» ровно так, как это делает страница.

const dashboard = [-7, -1, 0, 1, 7].map((offset) => {
  const date = day(offset);
  const counts = getDashboardCounts(date);
  const activeRooms = getActiveRooms();

  return {
    date,
    arrivals: counts.arrivals,
    departures: counts.departures,
    newRequests: counts.newRequests,
    occupiedByRoom: Object.fromEntries(Object.entries(counts.occupiedByRoom).sort()),
    totalUnits: activeRooms.reduce((sum, r) => sum + r.unitsCount, 0),
    freeUnits: activeRooms.reduce(
      (sum, room) => sum + Math.max(0, room.unitsCount - (counts.occupiedByRoom[room.id] ?? 0)),
      0
    ),
  };
});

const revenue = {
  today: sumRevenue(today, day(1)),
  last7: sumRevenue(day(-7), day(1)),
  last30: sumRevenue(day(-30), day(1)),
  next30: sumRevenue(today, day(31)),
};

// ── Отказ при попытке заявки на полностью занятые даты ─────────────────────────
// Без notBefore: проверяется правило занятости, а не запрет на прошедшую дату.
// Плюс вариант с notBefore — ровно как его зовёт POST /api/bookings.

const quotes = getRooms().flatMap((room) => {
  const ranges = getBookedRanges(room.id);
  const full = [...fullyBookedNights(ranges, room.unitsCount)].sort();
  const free = Array.from({ length: 71 }, (_, i) => day(i - 30)).filter((d) => !full.includes(d));
  const ask = (checkIn: string, notBefore?: string) => {
    const quote = quoteStay(
      { roomId: room.id, checkIn, checkOut: addDay(checkIn), guests: 1, upsellIds: [] },
      notBefore ? { notBefore } : {}
    );
    return {
      roomId: room.id,
      checkIn,
      notBefore: notBefore ?? null,
      result: quote.ok ? { ok: true, totalPrice: quote.totalPrice } : { ok: false, error: quote.error },
    };
  };

  // Свободные даты: редкая выборка по всему диапазону плюс все дни окна фикстуры — там лежит
  // обратный контроль (отменённые, неявка и выехавший номер не занимают, место обязано остаться).
  const freeSample = [...new Set([...free.filter((_, i) => i % 9 === 0), ...free.filter((d) => d >= day(30))])];

  return [
    ...full.map((d) => ask(d)),
    ...full.filter((d) => d >= today).map((d) => ask(d, today)),
    ...freeSample.sort().map((d) => ask(d)),
  ];
});

// ── Статистика гостей ──────────────────────────────────────────────────────────
// Список статусов для «ближайшего заезда» написан литералами внутри SQL — под правкой.

const guests = findGuests({}, { limit: 100, offset: 0, today }).guests.map((guest) => ({
  id: guest.id,
  bookingsCount: guest.bookingsCount,
  staysCount: guest.staysCount,
  revenue: guest.revenue,
  nextCheckIn: guest.nextCheckIn,
}));

// ── Вывод ──────────────────────────────────────────────────────────────────────

const snapshot = {
  // Печатается в снимок намеренно: два прогона с разным моментом обязаны
  // разойтись в первой же строке дифа, а не размазаться по датам ниже.
  now: now.toISOString(),
  today,
  chessboardStatuses: [...CHESSBOARD_STATUSES] as BookingStatus[],
  fixture,
  occupancy,
  occupancyExcluding,
  inProgressFilter,
  chessboard,
  dashboard,
  revenue,
  quotes,
  guests,
};

const out = arg("out");
const json = `${JSON.stringify(snapshot, null, 2)}\n`;
if (out) {
  fs.writeFileSync(out, json);
  console.error(`Снимок: ${out} (now=${snapshot.now}, today=${today})`);
} else {
  process.stdout.write(json);
}
