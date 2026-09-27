import { db } from "@/lib/db";
import { CLOSING_STATUSES, CONFIRMED_ON_CREATE, REVENUE_STATUSES } from "@/lib/bookingLifecycle";
import { hotelToday } from "@/lib/dates";
import { createGuestToken, isGuestToken } from "@/lib/guestLink";
import { getActiveRooms } from "@/lib/rooms";
import { roomHoldCondition } from "@/lib/roomHold";
import { escapeLike, placeholders } from "@/lib/db/sql";
import { upsertGuest } from "@/lib/db/upsertGuest";
import type {
  BookingInput,
  BookingRecord,
  BookingSource,
  BookingStatus,
  DateRange,
  HoldExtension,
} from "@/types";

interface BookingRow {
  id: number;
  room_id: string;
  check_in: string;
  check_out: string;
  guests: number;
  upsell_ids: string;
  guest_name: string;
  contact: string;
  contact_email: string | null;
  total_price: number;
  status: BookingStatus;
  source: BookingSource;
  internal_note: string;
  guest_id: number | null;
  notified_telegram: number;
  notified_email: number;
  guest_token: string;
  created_at: string;
  hold_until: string | null;
  hold_extensions: string;
  updated_at: string | null;
  confirmed_at: string | null;
  checked_in_at: string | null;
  checked_out_at: string | null;
  closed_at: string | null;
  closed_from: BookingStatus | null;
}

function rowToRecord(row: BookingRow): BookingRecord {
  return {
    id: row.id,
    roomId: row.room_id,
    checkIn: row.check_in,
    checkOut: row.check_out,
    guests: row.guests,
    upsellIds: JSON.parse(row.upsell_ids) as string[],
    guestName: row.guest_name,
    contact: row.contact,
    contactEmail: row.contact_email,
    totalPrice: row.total_price,
    status: row.status,
    source: row.source,
    internalNote: row.internal_note,
    guestId: row.guest_id,
    notifiedTelegram: Boolean(row.notified_telegram),
    notifiedEmail: Boolean(row.notified_email),
    guestToken: row.guest_token,
    createdAt: row.created_at,
    holdUntil: row.hold_until,
    holdExtensions: JSON.parse(row.hold_extensions) as HoldExtension[],
    updatedAt: row.updated_at,
    confirmedAt: row.confirmed_at,
    checkedInAt: row.checked_in_at,
    checkedOutAt: row.checked_out_at,
    closedAt: row.closed_at,
    closedFrom: row.closed_from,
  };
}

export function createBooking(
  input: BookingInput & {
    totalPrice: number;
    status: BookingStatus;
    source?: BookingSource;
    internalNote?: string;
    /**
     * До какого момента заявка держит номер. Поле обязательное и считается вызывающим
     * через holdUntilForNewRecord (lib/roomHold.ts): срок зависит от момента приёма, а тот
     * же момент нужен вызывающему для текста гостю — считать его дважды нельзя, иначе
     * обещанный срок и записанный разойдутся на границе окна.
     */
    holdUntil: string | null;
  }
): BookingRecord {
  // Гость создаётся или находится здесь, а не в роутах: бронь с сайта, ручная и из сида
  // одинаково попадают в карточку гостя
  const insert = db.transaction(() => {
    const guestId = upsertGuest(db, { fullName: input.guestName, contact: input.contact });

    return db
      .prepare(
        `INSERT INTO bookings
           (room_id, check_in, check_out, guests, upsell_ids, guest_name, contact,
            contact_email, total_price, status, source, internal_note, guest_id, guest_token,
            hold_until, confirmed_at, checked_in_at)
         VALUES
           (@roomId, @checkIn, @checkOut, @guests, @upsellIds, @guestName, @contact,
            @contactEmail, @totalPrice, @status, @source, @internalNote, @guestId, @guestToken,
            @holdUntil,
            CASE WHEN @confirmed THEN datetime('now') END,
            CASE WHEN @status = 'checked_in' THEN datetime('now') END)`
      )
      .run({
        roomId: input.roomId,
        checkIn: input.checkIn,
        checkOut: input.checkOut,
        guests: input.guests,
        upsellIds: JSON.stringify(input.upsellIds),
        guestName: input.guestName,
        contact: input.contact,
        // Пустая строка и отсутствие поля — одно и то же: почты нет
        contactEmail: input.contactEmail || null,
        totalPrice: input.totalPrice,
        status: input.status,
        source: input.source ?? "guest",
        internalNote: input.internalNote ?? "",
        guestId,
        // Токен выдаётся здесь, а не вызывающим: он нужен каждой записи без исключений,
        // и забыть его при создании брони из админки или из сида быть не должно.
        guestToken: createGuestToken(),
        holdUntil: input.holdUntil,
        confirmed: CONFIRMED_ON_CREATE.includes(input.status) ? 1 : 0,
      });
  });

  return getBookingById(Number(insert().lastInsertRowid))!;
}

export function getBookingById(id: number): BookingRecord | undefined {
  const row = db.prepare("SELECT * FROM bookings WHERE id = ?").get(id) as BookingRow | undefined;
  return row ? rowToRecord(row) : undefined;
}

/**
 * Запись по токену страницы заявки — единственный способ, которым гость попадает к своим
 * данным. Строка из адреса сначала проверяется на форму токена: мусор и попытки подставить
 * что-то своё не должны доходить до запроса.
 */
export function getBookingByGuestToken(token: string): BookingRecord | undefined {
  if (!isGuestToken(token)) return undefined;
  const row = db.prepare("SELECT * FROM bookings WHERE guest_token = ?").get(token) as
    | BookingRow
    | undefined;
  return row ? rowToRecord(row) : undefined;
}

export interface BookingFilters {
  statuses?: readonly BookingStatus[];
  /** Проживание пересекается с периодом [from, to] — даты ГГГГ-ММ-ДД включительно */
  from?: string;
  to?: string;
  /** Имя гостя или контакт; для телефона сравниваются только цифры */
  query?: string;
}

function buildWhere(filters: BookingFilters): { sql: string; params: unknown[] } {
  const conditions: string[] = [];
  const params: unknown[] = [];

  if (filters.statuses && filters.statuses.length > 0) {
    conditions.push(`status IN (${placeholders(filters.statuses)})`);
    params.push(...filters.statuses);
  }
  if (filters.from) {
    conditions.push("check_out > ?");
    params.push(filters.from);
  }
  if (filters.to) {
    conditions.push("check_in <= ?");
    params.push(filters.to);
  }

  const query = filters.query?.trim();
  if (query) {
    const text = `%${escapeLike(query.toLocaleLowerCase("ru-RU"))}%`;
    const matches = ["casefold(guest_name) LIKE ? ESCAPE '\\'", "casefold(contact) LIKE ? ESCAPE '\\'"];
    params.push(text, text);

    // «8 900…» и «+7 900…» — один и тот же российский номер
    let phoneDigits = query.replace(/\D/g, "");
    if (phoneDigits.length === 11 && phoneDigits.startsWith("8")) phoneDigits = `7${phoneDigits.slice(1)}`;
    if (phoneDigits.length >= 3) {
      matches.push("digits(contact) LIKE ?");
      params.push(`%${phoneDigits}%`);
    }
    conditions.push(`(${matches.join(" OR ")})`);
  }

  return { sql: conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "", params };
}

/** Страница списка броней: сначала новые. Фильтрация в SQL — список растёт вместе с отелем. */
export function findBookings(
  filters: BookingFilters,
  { limit, offset }: { limit: number; offset: number }
): { bookings: BookingRecord[]; total: number } {
  const where = buildWhere(filters);
  const { total } = db
    .prepare(`SELECT COUNT(*) AS total FROM bookings ${where.sql}`)
    .get(...where.params) as { total: number };
  const rows = db
    .prepare(`SELECT * FROM bookings ${where.sql} ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`)
    .all(...where.params, limit, offset) as BookingRow[];

  return { bookings: rows.map(rowToRecord), total };
}

/** Брони с этими статусами, пересекающие период [from, to) — для шахматки */
export function findBookingsInPeriod(
  from: string,
  to: string,
  statuses: readonly BookingStatus[]
): BookingRecord[] {
  const rows = db
    .prepare(
      `SELECT * FROM bookings
       WHERE status IN (${placeholders(statuses)}) AND check_in < ? AND check_out > ?
       ORDER BY check_in, id`
    )
    .all(...statuses, to, from) as BookingRow[];
  return rows.map(rowToRecord);
}

/**
 * Периоды, в которые бронь занимает номер этого типа — правило занятости целиком в
 * lib/roomHold.ts. excludeId — при редактировании бронь не должна конкурировать сама с собой.
 * now — момент, на который считается занятость: у заявки она зависит от срока удержания.
 * Значение по умолчанию годится везде, кроме скрипта-снимка, которому нужен заданный момент.
 */
export function getBookedRanges(
  roomId: string,
  { excludeId, now }: { excludeId?: number; now?: Date } = {}
): DateRange[] {
  const hold = roomHoldCondition(now);
  const rows = db
    .prepare(
      `SELECT check_in, check_out FROM bookings
       WHERE room_id = ? AND ${hold.sql} AND id != ?`
    )
    .all(roomId, ...hold.params, excludeId ?? -1) as { check_in: string; check_out: string }[];

  return rows.map((r) => ({ checkIn: r.check_in, checkOut: r.check_out }));
}

/**
 * Меняет статус, только если бронь всё ещё в статусе `from`: два администратора, нажавшие
 * разные кнопки одновременно, не перезапишут друг друга. undefined — статус уже изменился.
 * Разрешён ли переход, проверяет вызывающий через lib/bookingLifecycle.ts.
 * Попутно ставит момент перехода: подтверждения, заезда, выезда или закрытия, а при закрытии —
 * и статус, из которого закрыли.
 */
export function transitionBookingStatus(
  id: number,
  from: BookingStatus,
  to: BookingStatus
): BookingRecord | undefined {
  const result = db
    .prepare(
      `UPDATE bookings SET
         status = @to,
         updated_at = datetime('now'),
         confirmed_at = CASE WHEN @to = 'confirmed' THEN datetime('now') ELSE confirmed_at END,
         checked_in_at = CASE WHEN @to = 'checked_in' THEN datetime('now') ELSE checked_in_at END,
         checked_out_at = CASE WHEN @to = 'checked_out' THEN datetime('now') ELSE checked_out_at END,
         closed_at = CASE WHEN @closing THEN datetime('now') ELSE closed_at END,
         closed_from = CASE WHEN @closing THEN @from ELSE closed_from END
       WHERE id = @id AND status = @from`
    )
    .run({ id, from, to, closing: CLOSING_STATUSES.includes(to) ? 1 : 0 });

  return result.changes > 0 ? getBookingById(id) : undefined;
}

/**
 * Записать продлённый срок удержания и строку истории — только если заявка всё ещё новая и
 * срок тот же, что видел администратор (`expected`). Иначе undefined: заявку за это время
 * подтвердили, отклонили или продлили в другой вкладке. Проверка занятости — у вызывающего
 * (lib/holdExtension.ts), в той же транзакции.
 */
export function setRequestHold(
  id: number,
  expected: string | null,
  extension: HoldExtension
): BookingRecord | undefined {
  const result = db
    .prepare(
      `UPDATE bookings SET
         hold_until = @to,
         hold_extensions = json_insert(hold_extensions, '$[#]', json(@entry)),
         updated_at = datetime('now')
       WHERE id = @id AND status = 'pending' AND hold_until IS @expected`
    )
    .run({ id, expected, to: extension.to, entry: JSON.stringify(extension) });

  return result.changes > 0 ? getBookingById(id) : undefined;
}

export function updateBookingNote(id: number, internalNote: string): BookingRecord | undefined {
  db.prepare("UPDATE bookings SET internal_note = ?, updated_at = datetime('now') WHERE id = ?").run(
    internalNote,
    id
  );
  return getBookingById(id);
}

export function updateBookingDetails(
  id: number,
  details: BookingInput & { totalPrice: number }
): BookingRecord | undefined {
  db.transaction(() => {
    // Контакт в брони исправили — бронь переходит к гостю с этим контактом
    const guestId = upsertGuest(db, { fullName: details.guestName, contact: details.contact });
    db.prepare(
      `UPDATE bookings SET
         room_id = @roomId, check_in = @checkIn, check_out = @checkOut, guests = @guests,
         upsell_ids = @upsellIds, guest_name = @guestName,
         contact = @contact, contact_email = @contactEmail, total_price = @totalPrice,
         guest_id = @guestId, updated_at = datetime('now')
       WHERE id = @id`
    ).run({
      ...details,
      upsellIds: JSON.stringify(details.upsellIds),
      // Гость ошибся в адресе и позвонил — администратор исправляет его здесь, и следующее
      // письмо уходит уже на верный: письма собираются по записи в момент отправки
      contactEmail: details.contactEmail || null,
      guestId,
      id,
    });
  })();
  return getBookingById(id);
}

/** История гостя: все его брони, включая отменённые, — сначала самые поздние заезды */
export function findBookingsByGuest(guestId: number): BookingRecord[] {
  const rows = db
    .prepare("SELECT * FROM bookings WHERE guest_id = ? ORDER BY check_in DESC, id DESC")
    .all(guestId) as BookingRow[];
  return rows.map(rowToRecord);
}

/** Письмо администратору о новой заявке ушло. Второго канала нет — см. lib/notifications/index.ts */
export function markAdminEmailNotified(id: number): void {
  db.prepare("UPDATE bookings SET notified_email = 1 WHERE id = ?").run(id);
}

/** Доход за период — полная сумма броней, заезд которых попадает в диапазон [from, to). */
export function sumRevenue(from: string, to: string): number {
  const row = db
    .prepare(
      `SELECT COALESCE(SUM(total_price), 0) AS total FROM bookings
       WHERE status IN (${placeholders(REVENUE_STATUSES)}) AND check_in >= ? AND check_in < ?`
    )
    .get(...REVENUE_STATUSES, from, to) as { total: number };

  return row.total;
}

/** Ожидаются или уже заехали сегодня. Новые заявки сюда не входят — у них своя карточка. */
const ARRIVAL_STATUSES: readonly BookingStatus[] = ["confirmed", "checked_in"];
/** Должны выехать сегодня или уже выехали */
const DEPARTURE_STATUSES: readonly BookingStatus[] = ["confirmed", "checked_in", "checked_out"];

export interface DashboardCounts {
  arrivals: number;
  departures: number;
  newRequests: number;
  /** room_id → сколько номеров этого типа занято в ночь на `date` */
  occupiedByRoom: Record<string, number>;
}

/** Цифры дашборда отдельными COUNT-запросами — без загрузки всех броней в память. */
export function getDashboardCounts(date: string, now?: Date): DashboardCounts {
  const count = (sql: string, ...params: unknown[]) =>
    (db.prepare(sql).get(...params) as { n: number }).n;

  // «Свободно номеров» на дашборде — тот же счёт занятости, что у календаря и проверки заявки
  const hold = roomHoldCondition(now);
  const occupiedRows = db
    .prepare(
      `SELECT room_id, COUNT(*) AS n FROM bookings
       WHERE ${hold.sql} AND check_in <= ? AND check_out > ?
       GROUP BY room_id`
    )
    .all(...hold.params, date, date) as { room_id: string; n: number }[];

  return {
    arrivals: count(
      `SELECT COUNT(*) AS n FROM bookings WHERE check_in = ? AND status IN (${placeholders(ARRIVAL_STATUSES)})`,
      date,
      ...ARRIVAL_STATUSES
    ),
    departures: count(
      `SELECT COUNT(*) AS n FROM bookings WHERE check_out = ? AND status IN (${placeholders(DEPARTURE_STATUSES)})`,
      date,
      ...DEPARTURE_STATUSES
    ),
    newRequests: count("SELECT COUNT(*) AS n FROM bookings WHERE status = 'pending'"),
    occupiedByRoom: Object.fromEntries(occupiedRows.map((r) => [r.room_id, r.n])),
  };
}

export interface DashboardStats {
  arrivals: number;
  departures: number;
  newRequests: number;
  freeUnits: number;
  totalUnits: number;
}

/**
 * Плитки дашборда одним вызовом: занятость (getDashboardCounts) + активные номера. Раньше
 * «Свободно номеров» считалось инлайном на странице дашборда — вынесено сюда, чтобы у той же
 * страницы и у опроса задачи 7 (app/api/admin/live) была одна версия расчёта, а не две.
 */
export function getDashboardStats(now: Date = new Date()): DashboardStats {
  const rooms = getActiveRooms();
  const totalUnits = rooms.reduce((sum, r) => sum + r.unitsCount, 0);
  const counts = getDashboardCounts(hotelToday(now), now);
  // Нижняя граница 0 на случай перебронирования сверх unitsCount в старых данных
  const freeUnits = rooms.reduce(
    (sum, room) => sum + Math.max(0, room.unitsCount - (counts.occupiedByRoom[room.id] ?? 0)),
    0
  );
  return {
    arrivals: counts.arrivals,
    departures: counts.departures,
    newRequests: counts.newRequests,
    freeUnits,
    totalUnits,
  };
}

/** Последние заявки, ждущие ответа, — для тоста и полосы обновления (задача 7). id по убыванию. */
export function recentPendingSummaries(
  limit: number
): Pick<BookingRecord, "id" | "guestName" | "checkIn" | "checkOut">[] {
  const rows = db
    .prepare(
      `SELECT id, guest_name, check_in, check_out FROM bookings
       WHERE status = 'pending' ORDER BY id DESC LIMIT ?`
    )
    .all(limit) as { id: number; guest_name: string; check_in: string; check_out: string }[];
  return rows.map((r) => ({ id: r.id, guestName: r.guest_name, checkIn: r.check_in, checkOut: r.check_out }));
}

/**
 * Максимальный id среди заявок, ждущих ответа, — курсор «докуда всё уже учли» (задача 7). Не
 * зависит от смены статуса: если заявку подтвердили, из подсчёта она уходит, но её id уже был
 * учтён раньше — это осознанно, см. PANORAMA-FEEDBACK-PLAN.md, задача 7.
 */
export function latestPendingId(): number {
  const row = db.prepare("SELECT MAX(id) AS id FROM bookings WHERE status = 'pending'").get() as {
    id: number | null;
  };
  return row.id ?? 0;
}
