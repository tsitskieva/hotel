import Database from "better-sqlite3";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { BookingStatus } from "@/types";

/**
 * Снимок наблюдаемого поведения трёх понятий о статусах брони: «занимает номер»,
 * «в работе у администратора», «видна в шахматке». Нужен, чтобы правка этих понятий
 * доказуемо не меняла поведение: снимок снимается до и после и сравнивается построчно.
 *
 * Автотестов в проекте нет, поэтому это единственная машинная проверка. Запускать
 * оба раза на ОДНОЙ базе и с ОДНИМ --now, иначе диф покажет расхождения, которых нет:
 *
 *   NOW=$(date -Iseconds)
 *   npx tsx scripts/booking-concepts-snapshot.ts --now="$NOW" --out=before.json
 *   # правка
 *   npx tsx scripts/booking-concepts-snapshot.ts --now="$NOW" --out=after.json
 *   diff before.json after.json
 *
 * РАБОЧАЯ БАЗА ТОЛЬКО ЧИТАЕТСЯ, в том числе без DATABASE_PATH. Источник — DATABASE_PATH или
 * data/hotel.db; он открывается на чтение, копия снимается через `backup()` во временную папку
 * ОС, фикстура пишется в копию, копия удаляется в конце. Если база между прогонами меняется
 * (работает `npm run dev`), сравнивать на одной сохранённой копии: DATABASE_PATH=/путь/base.db
 * у обоих прогонов. Демо-данные на отдельной базе:
 *
 *   DATABASE_PATH=/путь/base.db npm run db:seed -- --reset
 *
 * Перед снятием снимка в копию добавляется фикстура полностью занятых дат (см. applyFixture):
 * в демо-данных их нет, а без них проверка отказа на занятые даты пустая. Фикстура
 * детерминирована и одинакова в обоих прогонах; отключается флагом --no-fixture.
 *
 * --multi (задача 11) добавляет вторую фикстуру — заявки на несколько номеров (новая на три
 * номера с действующим сроком, новая на два с истёкшим, подтверждённая на два) — и раздел
 * `requests`: список и фильтры, «Новых заявок», заезды и выезды, курсор нового и уведомление,
 * гость и его история, занятость на ночах фикстуры, проверка заявки без самой себя. Без флага
 * снимок прежний: сравнение до/после на базе без многономерных заявок идёт без него.
 *
 * Время передаётся моментом, а не датой: срок удержания заявки истекает внутри суток,
 * и проверять его придётся на конкретных моментах. Календарная дата выводится отсюда же —
 * по часовому поясу отеля (lib/dates.ts), а не по поясу сервера.
 *
 * ЧАСОВЫЕ ПОЯСА. Снимок обязан не зависеть от пояса сервера. Это и есть главная проверка
 * для правки часовых поясов: один и тот же --now под разными TZ должен давать побайтово
 * одинаковый JSON. Ломается это около полуночи по времени отеля, поэтому проверять нужно
 * именно там, а не в середине дня:
 *
 *   for TZ_NAME in UTC Europe/Moscow Asia/Vladivostok America/Los_Angeles; do
 *     TZ=$TZ_NAME DATABASE_PATH=/путь/base.db npx tsx scripts/booking-concepts-snapshot.ts \
 *       --now="2026-09-22T00:30:00+03:00" --out=/tmp/tz-${TZ_NAME//\//_}.json
 *   done
 *   # все файлы обязаны совпасть
 *
 * Снимки, снятые ДО правки часовых поясов, сравнимы с новыми только под тем поясом, в
 * котором живёт сам отель (для «Панорамы» — TZ=Europe/Moscow): там «сегодня» по серверу и
 * «сегодня» по отелю совпадали, и диф должен быть пустым, кроме новой строки hotelTimeZone.
 * Под любым другим TZ старый снимок считал «сегодня» по серверу — расхождение с ним
 * ожидаемо и является целью правки. Правильный ориентир для таких прогонов — не старый
 * снимок своего пояса, а новый снимок пояса отеля.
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

// Путь считается здесь, а не берётся из lib/db/path.ts: тот читает DATABASE_PATH при загрузке,
// а модули базы должны загрузиться уже с путём к копии
const SOURCE = process.env.DATABASE_PATH ?? path.join(process.cwd(), "data", "hotel.db");
const WORK_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "panorama-snapshot-"));
const COPY = path.join(WORK_DIR, "snapshot.db");

async function main() {
  if (!fs.existsSync(SOURCE)) {
    console.error(`Нет базы ${SOURCE}. Запустите сначала «npm run db:seed».`);
    process.exitCode = 2;
    return;
  }
  const source = new Database(SOURCE, { readonly: true, fileMustExist: true });
  await source.backup(COPY);
  source.close();
  process.env.DATABASE_PATH = COPY;

  // Модули базы — только после подмены пути: при загрузке lib/db открывает соединение
  const { addDay, freeUnitsForStay, fullyBookedNights } = await import("@/lib/availability");
  const { ACTIVE_STATUS_FILTER, BOOKINGS_PAGE_SIZE, parseBookingQuery } = await import("@/lib/bookingFilters");
  const { BOOKING_STATUSES } = await import("@/lib/bookingLifecycle");
  const { quoteRequest, quoteStay } = await import("@/lib/bookingQuote");
  const { CHESSBOARD_STATUSES, buildChessboard, chessboardDays } = await import("@/lib/chessboard");
  const { HOTEL_TIME_ZONE, hotelDateOf, shiftDays, toSqliteTimestamp } = await import("@/lib/dates");
  const { db } = await import("@/lib/db");
  const {
    findBookings,
    findBookingsByGuest,
    findBookingsInPeriod,
    getBookedRanges,
    getDashboardCounts,
    latestPendingId,
    recentPendingSummaries,
    sumRevenue,
  } = await import("@/lib/db/bookings");
  const { findGuests, getGuestById } = await import("@/lib/db/guests");
  const { HOTEL_SCHEDULE, computeRequestHold, holdsRoom, requestHoldExpired } = await import("@/lib/roomHold");
  const { getActiveRooms, getRooms } = await import("@/lib/rooms");

  const today = hotelDateOf(now);

  /** Дата со смещением в днях от `today` */
  function day(offset: number): string {
    return shiftDays(today, offset);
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
   * только новые заявки, у третьего одна подтверждённая бронь соседствует с отменённой,
   * отклонённой, неявкой и выехавшим — они номер занимать не должны, и это обратный контроль: место
   * обязано остаться свободным.
   *
   * Срок удержания у заявок фикстуры задан литералом и заведомо не истекает: фикстура
   * проверяет правило занятости, а не срок, и её строки не должны шевелиться от того,
   * каким моментом снят снимок. Истечение срока показывают демо-заявки сида.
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
      // Задача 10: отказ по заявке номер не занимает — даже с незакончившимся сроком удержания,
      // который остаётся в записи после отказа (срок ей задан ниже). В конце списка — чтобы id
      // прежних строк фикстуры не сдвинулись и диф до/после показал только новую строку
      { room: 2, status: "declined", from: 38, to: 40, count: 1 },
    ];

    const insert = db.prepare(
      `INSERT INTO bookings (id, room_id, check_in, check_out, guests, upsell_ids, guest_name,
         contact, total_price, status, source, internal_note, guest_id, created_at, hold_until)
       VALUES (@id, @roomId, @checkIn, @checkOut, 1, '[]', @guestName,
         '+7 900 000-90-01', 10000, @status, 'admin', 'фикстура снимка', NULL, '2000-01-01 00:00:00',
         @holdUntil)`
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
            // Срок удержания есть у заявки и остаётся у отклонённой: переход его не очищает
            holdUntil: plan.status === "pending" || plan.status === "declined" ? "2099-01-01 00:00:00" : null,
          };
          insert.run(row);
          added.push({ id: row.id, roomId: row.roomId, status: plan.status, checkIn: row.checkIn });
        }
      }
    })();

    return added;
  }

  const fixture = flag("no-fixture") ? [] : applyFixture();

  /**
   * Фикстура заявок на несколько номеров (--multi). Сырой INSERT с заданными id и request_id — по
   * той же причине, что и выше. Свой гость (id 9901), чтобы проверить счёт обращений: заявка на
   * три номера — одно обращение. Даты +42…+47 — за первой фикстурой и за сидом.
   */
  const MULTI_PHONE = "+7 900 000-90-04";
  const MULTI_GUEST = 9901;
  function applyMultiFixture() {
    const rooms = getActiveRooms();
    const [first, second, third = rooms[1]] = rooms;
    if (!first || !second) return [];
    const plans: { id: number; requestId: number; room: string; status: BookingStatus; from: number; to: number; hold: string | null }[] = [
      // Новая на три номера (два одной категории), срок действует
      { id: 9101, requestId: 9101, room: first.id, status: "pending", from: 42, to: 44, hold: "2099-01-01 00:00:00" },
      { id: 9102, requestId: 9101, room: first.id, status: "pending", from: 42, to: 44, hold: "2099-01-01 00:00:00" },
      { id: 9103, requestId: 9101, room: second.id, status: "pending", from: 42, to: 44, hold: "2099-01-01 00:00:00" },
      // Новая на два номера, срок истёк — номера не держит, но в работе
      { id: 9104, requestId: 9104, room: first.id, status: "pending", from: 42, to: 44, hold: "2000-01-01 00:00:00" },
      { id: 9105, requestId: 9104, room: third.id, status: "pending", from: 42, to: 44, hold: "2000-01-01 00:00:00" },
      // Подтверждённая на два номера
      { id: 9106, requestId: 9106, room: second.id, status: "confirmed", from: 45, to: 47, hold: null },
      { id: 9107, requestId: 9106, room: third.id, status: "confirmed", from: 45, to: 47, hold: null },
    ];

    db.transaction(() => {
      db.prepare(
        `INSERT INTO guests (id, full_name, contact, contact_key, created_at)
         VALUES (?, 'Фикстура заявок', ?, '79000009004', '2000-01-01 00:00:00')`
      ).run(MULTI_GUEST, MULTI_PHONE);
      const insert = db.prepare(
        `INSERT INTO bookings (id, request_id, room_id, check_in, check_out, guests, upsell_ids, guest_name,
           contact, total_price, status, source, internal_note, guest_id, created_at, hold_until)
         VALUES (@id, @requestId, @room, @checkIn, @checkOut, 1, '[]', 'Фикстура заявок',
           @phone, 10000, @status, 'admin', 'фикстура снимка, заявки', @guest, '2000-01-02 00:00:00', @hold)`
      );
      for (const plan of plans) {
        insert.run({ ...plan, checkIn: day(plan.from), checkOut: day(plan.to), phone: MULTI_PHONE, guest: MULTI_GUEST });
      }
    })();

    return plans.map((plan) => ({ id: plan.id, requestId: plan.requestId, roomId: plan.room, status: plan.status, checkIn: day(plan.from) }));
  }

  const multiFixture = flag("multi") ? applyMultiFixture() : null;

  // ── Понятие 1: занимает номер ──────────────────────────────────────────────────
  // Периоды занятости, полностью занятые ночи и свободные места на каждую дату
  // диапазона −30…+40 от «сегодня» — там демо-данные содержат брони всех шести статусов.

  const occupancy = getRooms().map((room) => {
    const ranges = getBookedRanges(room.id, { now });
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

  // Занятость с исключением заявки (режим редактирования): заявка не конкурирует сама с собой.
  // Имя поля в выводе — прежнее: по нему снимок сравнивается со снятыми до задачи 11
  const occupancyExcluding = getRooms().flatMap((room) => {
    const ids = findBookings({ statuses: undefined }, { limit: 5, offset: 0 }).bookings.map((b) => b.id);
    return ids.map((excludeId) => ({
      roomId: room.id,
      excludeId,
      bookedRanges: sorted(getBookedRanges(room.id, { excludeRequestId: excludeId, now }), (r) => `${r.checkIn}|${r.checkOut}`),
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
    const types = buildChessboard(getRooms(), bookings, days, now);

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
    const counts = getDashboardCounts(date, now);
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
    const ranges = getBookedRanges(room.id, { now });
    const full = [...fullyBookedNights(ranges, room.unitsCount)].sort();
    const free = Array.from({ length: 71 }, (_, i) => day(i - 30)).filter((d) => !full.includes(d));
    const ask = (checkIn: string, notBefore?: string) => {
      const quote = quoteStay(
        { roomId: room.id, checkIn, checkOut: addDay(checkIn), guests: 1, upsellIds: [] },
        notBefore ? { notBefore, now } : { now }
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

  // ── Удержание номера по заявке (раздел 9.1) ────────────────────────────────────
  // Правило на текущий момент и состояние каждой записи в базе: держит ли она номер и
  // до какого момента. Заявки печатаются все, остальные статусы — для контроля, что их
  // занятость от момента не зависит.

  const requestHold = {
    schedule: HOTEL_SCHEDULE,
    computed: (() => {
      const hold = computeRequestHold(now);
      return {
        until: hold.until.toISOString(),
        untilStored: toSqliteTimestamp(hold.until),
        replyWindowStart: hold.replyWindowStart.toISOString(),
        withinResponseTime: hold.withinResponseTime,
      };
    })(),
    records: findBookings({}, { limit: 200, offset: 0 }).bookings
      .map((booking) => ({
        id: booking.id,
        status: booking.status,
        holdUntil: booking.holdUntil,
        holdsRoom: holdsRoom(booking, now),
        expired: requestHoldExpired(booking, now),
      }))
      .sort((a, b) => a.id - b.id),
  };

  // ── Заявки на несколько номеров (--multi) ──────────────────────────────────────
  // Всё, что считает заявки, а не номера, — на фикстуре заявок; номера считают занятость.

  const requests = multiFixture && {
    fixture: multiFixture,
    list: (() => {
      const result = findBookings({ query: MULTI_PHONE }, { limit: 50, offset: 0 });
      return { total: result.total, ids: result.bookings.map((b) => b.id) };
    })(),
    filters: (["pending", "confirmed"] as BookingStatus[]).map((status) => ({
      status,
      total: findBookings({ statuses: [status], query: MULTI_PHONE }, { limit: 50, offset: 0 }).total,
    })),
    dashboard: [42, 43, 44, 45, 46, 47].map((offset) => {
      const counts = getDashboardCounts(day(offset), now);
      return {
        date: day(offset),
        arrivals: counts.arrivals,
        departures: counts.departures,
        newRequests: counts.newRequests,
        occupiedByRoom: Object.fromEntries(Object.entries(counts.occupiedByRoom).sort()),
      };
    }),
    latestPendingId: latestPendingId(),
    recentPending: recentPendingSummaries(20)
      .map((r) => r.id)
      .filter((id) => id >= 9100),
    guest: (() => {
      const guest = getGuestById(MULTI_GUEST, today);
      return guest && {
        bookingsCount: guest.bookingsCount,
        staysCount: guest.staysCount,
        revenue: guest.revenue,
        nextCheckIn: guest.nextCheckIn,
        history: findBookingsByGuest(MULTI_GUEST).map((b) => b.id),
      };
    })(),
    freeUnits: getRooms().map((room) => ({
      roomId: room.id,
      nights42to44: freeUnitsForStay(getBookedRanges(room.id, { now }), room.unitsCount, day(42), day(44)),
      nights45to47: freeUnitsForStay(getBookedRanges(room.id, { now }), room.unitsCount, day(45), day(47)),
    })),
    // Подтверждение новой заявки на три номера: без самой себя, отказ только по занятости
    quoteSelf: (() => {
      const rows = multiFixture.filter((row) => row.requestId === 9101);
      const quote = quoteRequest(
        { checkIn: day(42), checkOut: day(44), rooms: rows.map((row) => ({ roomId: row.roomId, guests: 1, upsellIds: [] })) },
        { excludeRequestId: 9101, requireActive: false, now }
      );
      return quote.ok ? { ok: true, totalPrice: quote.totalPrice } : { ok: false, error: quote.error, roomId: quote.roomId };
    })(),
  };

  // ── Вывод ──────────────────────────────────────────────────────────────────────

  const snapshot = {
    // Печатаются в снимок намеренно: два прогона с разным моментом или разным поясом отеля
    // обязаны разойтись в первых же строках дифа, а не размазаться по датам ниже.
    // Пояса СЕРВЕРА здесь нет и быть не должно: снимок от него не зависит, и печать его
    // сделала бы дифы между прогонами в разных TZ заведомо непустыми.
    now: now.toISOString(),
    hotelTimeZone: HOTEL_TIME_ZONE,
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
    requestHold,
    // Только с --multi: без флага ключа нет, и снимок побайтово прежний
    ...(requests ? { requests } : {}),
  };

  const out = arg("out");
  const json = `${JSON.stringify(snapshot, null, 2)}\n`;
  if (out) {
    fs.writeFileSync(out, json);
    console.error(`Снимок: ${out} (now=${snapshot.now}, пояс отеля=${HOTEL_TIME_ZONE}, today=${today})`);
  } else {
    process.stdout.write(json);
  }

  db.close();
}

void main().finally(() => fs.rmSync(WORK_DIR, { recursive: true, force: true }));
