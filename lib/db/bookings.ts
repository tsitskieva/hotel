import { db } from "@/lib/db";
import { CLOSING_STATUSES, CONFIRMED_ON_CREATE, REVENUE_STATUSES } from "@/lib/bookingLifecycle";
import { hotelToday, toSqliteTimestamp } from "@/lib/dates";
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
  RequestRoom,
  RequestSummary,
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
  request_id: number;
  children: number | null;
}

/**
 * Агрегаты по всей заявке (число номеров, гости всего, сумма всех номеров, категории по
 * порядку) — одним коррелированным подзапросом на каждый агрегат, без похода в базу за каждой
 * заявкой отдельно (задача 11, этап 2). У заявки из одного номера agregаты совпадают с
 * одиночными полями строки.
 *
 * room_ids_raw разделён символом \x1e (record separator), а не запятой: room_id — слаг из
 * конфига, и в принципе не должен содержать запятую, но разделитель, которого точно не бывает
 * в тексте, надёжнее допущения.
 */
const REQUEST_AGGREGATES_SQL = `,
  (SELECT COUNT(*) FROM bookings rr WHERE rr.request_id = bookings.request_id) AS rooms_count,
  (SELECT SUM(guests) FROM bookings rr WHERE rr.request_id = bookings.request_id) AS guests_total,
  (SELECT SUM(total_price) FROM bookings rr WHERE rr.request_id = bookings.request_id) AS total_price_sum,
  (SELECT GROUP_CONCAT(room_id, char(30)) FROM
     (SELECT room_id FROM bookings rr WHERE rr.request_id = bookings.request_id ORDER BY rr.id)
  ) AS room_ids_raw`;

interface RequestSummaryRow extends BookingRow {
  rooms_count: number;
  guests_total: number;
  total_price_sum: number;
  room_ids_raw: string;
}

function rowToSummary(row: RequestSummaryRow): RequestSummary {
  return {
    ...rowToRecord(row),
    roomsCount: row.rooms_count,
    roomIds: row.room_ids_raw.split("\x1e"),
    guestsTotal: row.guests_total,
    totalPriceSum: row.total_price_sum,
  };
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
    requestId: row.request_id,
    children: row.children,
  };
}

/**
 * Строки заявки меняются только все вместе (задача 11): условие UPDATE совпало не со всеми
 * номерами заявки — значит, её за это время изменили (или строки разошлись мимо слоя записи).
 * Исключение откатывает транзакцию, в которой его бросили; вызывающий отвечает «заявку изменили».
 */
export class RequestChangedError extends Error {
  constructor(requestId: number) {
    super(`Заявка №${requestId} изменилась во время записи`);
    this.name = "RequestChangedError";
  }
}

/** Изменено ровно `expected` строк — иначе откат */
function expectRows(requestId: number, changes: number, expected: number): void {
  if (changes !== expected) throw new RequestChangedError(requestId);
}

/** Номер заявки со своей суммой — то, что пишется в строку */
export type PricedRoom = Omit<RequestRoom, "children"> & { children?: number | null; totalPrice: number };

/** Поля заявки при создании — одинаковые во всех её строках */
export interface NewRequestFields {
  checkIn: string;
  checkOut: string;
  guestName: string;
  contact: string;
  contactEmail?: string | null;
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
  /** Запись о согласии гостя (lib/documentAcceptance.ts): ложится только в первую строку, один раз на заявку */
  documentAcceptance?: string | null;
}

/**
 * Вставить строки новой заявки: номер 1 — якорь (его id становится номером заявки), остальные
 * по порядку. Проверки занятости здесь нет — её делает вызывающий в той же транзакции
 * (lib/requestWrites.ts); сид и проверочные скрипты зовут напрямую через createBooking.
 *
 * Моменты считаются один раз, из `now`, а не datetime('now') в каждой вставке: иначе строки
 * одной заявки разошлись бы на границе секунды. Токен страницы гостя — у каждой строки свой
 * (уникальный индекс), гостю выдаётся токен якоря.
 */
export function insertRequestRows(fields: NewRequestFields, rooms: PricedRoom[], now: Date = new Date()): BookingRecord {
  if (rooms.length === 0) throw new Error("Заявка без номеров");
  const moment = toSqliteTimestamp(now);

  const insert = db.transaction(() => {
    // Гость создаётся или находится здесь, а не в роутах: заявка с сайта, ручная и из сида
    // одинаково попадают в карточку гостя
    const guestId = upsertGuest(db, { fullName: fields.guestName, contact: fields.contact });
    const statement = db.prepare(
      `INSERT INTO bookings
         (room_id, check_in, check_out, guests, children, upsell_ids, guest_name, contact,
          contact_email, total_price, status, source, internal_note, guest_id, guest_token,
          hold_until, created_at, confirmed_at, checked_in_at, request_id, document_acceptance)
       VALUES
         (@roomId, @checkIn, @checkOut, @guests, @children, @upsellIds, @guestName, @contact,
          @contactEmail, @totalPrice, @status, @source, @internalNote, @guestId, @guestToken,
          @holdUntil, @createdAt, @confirmedAt, @checkedInAt, @requestId, @documentAcceptance)`
    );

    let requestId: number | null = null;
    for (const room of rooms) {
      const result = statement.run({
        roomId: room.roomId,
        checkIn: fields.checkIn,
        checkOut: fields.checkOut,
        guests: room.guests,
        children: room.children ?? null,
        upsellIds: JSON.stringify(room.upsellIds),
        guestName: fields.guestName,
        contact: fields.contact,
        // Пустая строка и отсутствие поля — одно и то же: почты нет
        contactEmail: fields.contactEmail || null,
        totalPrice: room.totalPrice,
        status: fields.status,
        source: fields.source ?? "guest",
        internalNote: fields.internalNote ?? "",
        guestId,
        // Токен выдаётся здесь, а не вызывающим: он нужен каждой записи без исключений,
        // и забыть его при создании брони из админки или из сида быть не должно.
        guestToken: createGuestToken(),
        holdUntil: fields.holdUntil,
        createdAt: moment,
        confirmedAt: CONFIRMED_ON_CREATE.includes(fields.status) ? moment : null,
        checkedInAt: fields.status === "checked_in" ? moment : null,
        requestId,
        documentAcceptance: requestId === null ? (fields.documentAcceptance ?? null) : null,
      });
      if (requestId === null) {
        requestId = Number(result.lastInsertRowid);
        // Триггер базы сделал бы то же самое; явно — чтобы код не зависел от триггера
        db.prepare("UPDATE bookings SET request_id = id WHERE id = ?").run(requestId);
      }
    }
    return requestId!;
  });

  return getBookingById(insert())!;
}

/** Запись о согласии гостя из первой строки заявки; нет строки или записи — null */
export function readRequestAcceptance(requestId: number): string | null {
  return (db.prepare("SELECT document_acceptance FROM bookings WHERE id = ? AND request_id = id").pluck().get(requestId) as string | null | undefined) ?? null;
}

/**
 * Заявка из одного номера — для сида, сценариев и проверочных скриптов, которые сами решают,
 * что номер свободен. Сайт и админка создают заявки через lib/requestWrites.ts.
 */
export function createBooking(
  input: BookingInput & Omit<NewRequestFields, keyof BookingInput> & { totalPrice: number; children?: number | null }
): BookingRecord {
  return insertRequestRows(input, [
    {
      roomId: input.roomId,
      guests: input.guests,
      children: input.children ?? null,
      upsellIds: input.upsellIds,
      totalPrice: input.totalPrice,
    },
  ]);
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

/** Строки заявки по порядку номеров: первая — якорь */
export function getRequestRows(requestId: number): BookingRecord[] {
  const rows = db
    .prepare("SELECT * FROM bookings WHERE request_id = ? ORDER BY id")
    .all(requestId) as BookingRow[];
  return rows.map(rowToRecord);
}

/** Номер заявки, к которой относится строка. undefined — такой строки нет */
export function resolveRequestId(id: number): number | undefined {
  const row = db.prepare("SELECT request_id FROM bookings WHERE id = ?").get(id) as
    | { request_id: number }
    | undefined;
  return row?.request_id;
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
  // Список — по заявкам (задача 11): строка-якорь представляет всю заявку, а поля, по которым
  // фильтруют (статус, даты, гость, контакт), у всех строк заявки одинаковы
  const conditions: string[] = ["id = request_id"];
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

/**
 * Страница списка: заявки, сначала новые, — строка-якорь на заявку, с агрегатами по всем её
 * номерам (задача 11, этап 2). Фильтрация в SQL — список растёт вместе с отелем.
 */
export function findBookings(
  filters: BookingFilters,
  { limit, offset }: { limit: number; offset: number }
): { bookings: RequestSummary[]; total: number } {
  const where = buildWhere(filters);
  const { total } = db
    .prepare(`SELECT COUNT(*) AS total FROM bookings ${where.sql}`)
    .get(...where.params) as { total: number };
  const rows = db
    .prepare(
      `SELECT *${REQUEST_AGGREGATES_SQL} FROM bookings ${where.sql} ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`
    )
    .all(...where.params, limit, offset) as RequestSummaryRow[];

  return { bookings: rows.map(rowToSummary), total };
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
 * Периоды, в которые строки занимают номер этого типа — правило занятости целиком в
 * lib/roomHold.ts, считается по строкам-номерам. excludeRequestId — при подтверждении, продлении
 * и правке заявка не должна конкурировать сама с собой (все её номера). `IS NOT`, а не `!=`:
 * строка без номера заявки из занятости не выпадает (задача 11).
 * now — момент, на который считается занятость: у заявки она зависит от срока удержания.
 * Значение по умолчанию годится везде, кроме скрипта-снимка, которому нужен заданный момент.
 */
export function getBookedRanges(
  roomId: string,
  { excludeRequestId, now }: { excludeRequestId?: number; now?: Date } = {}
): DateRange[] {
  const hold = roomHoldCondition(now);
  const rows = db
    .prepare(
      `SELECT check_in, check_out FROM bookings
       WHERE room_id = ? AND ${hold.sql} AND request_id IS NOT ?`
    )
    .all(roomId, ...hold.params, excludeRequestId ?? -1) as { check_in: string; check_out: string }[];

  return rows.map((r) => ({ checkIn: r.check_in, checkOut: r.check_out }));
}

/**
 * Меняет статус всей заявки, только если она всё ещё в статусе `from`: два администратора,
 * нажавшие разные кнопки одновременно, не перезапишут друг друга. Изменённых строк должно быть
 * ровно `rows` (число номеров заявки) — иначе RequestChangedError и откат: заявку изменили или
 * её строки разошлись. Разрешён ли переход, проверяет вызывающий через lib/bookingLifecycle.ts.
 * Попутно ставит момент перехода: подтверждения, заезда, выезда или закрытия, а при закрытии —
 * и статус, из которого закрыли.
 */
export function transitionRequestStatus(
  requestId: number,
  rows: number,
  from: BookingStatus,
  to: BookingStatus,
  now: Date = new Date()
): BookingRecord {
  return db.transaction(() => {
    const result = db
      .prepare(
        `UPDATE bookings SET
           status = @to,
           updated_at = @moment,
           confirmed_at = CASE WHEN @to = 'confirmed' THEN @moment ELSE confirmed_at END,
           checked_in_at = CASE WHEN @to = 'checked_in' THEN @moment ELSE checked_in_at END,
           checked_out_at = CASE WHEN @to = 'checked_out' THEN @moment ELSE checked_out_at END,
           closed_at = CASE WHEN @closing THEN @moment ELSE closed_at END,
           closed_from = CASE WHEN @closing THEN @from ELSE closed_from END
         WHERE request_id = @requestId AND status = @from`
      )
      .run({ requestId, from, to, moment: toSqliteTimestamp(now), closing: CLOSING_STATUSES.includes(to) ? 1 : 0 });
    expectRows(requestId, result.changes, rows);
    return getBookingById(requestId)!;
  })();
}

/**
 * Записать продлённый срок удержания и строку истории всем строкам заявки — только если она
 * всё ещё новая и срок тот же, что видел администратор (`expected`). Иначе RequestChangedError:
 * заявку за это время подтвердили, отклонили или продлили в другой вкладке. Проверка занятости —
 * у вызывающего (lib/holdExtension.ts), в той же транзакции.
 */
export function setRequestHold(
  requestId: number,
  rows: number,
  expected: string | null,
  extension: HoldExtension
): BookingRecord {
  return db.transaction(() => {
    const result = db
      .prepare(
        `UPDATE bookings SET
           hold_until = @to,
           hold_extensions = json_insert(hold_extensions, '$[#]', json(@entry)),
           updated_at = @at
         WHERE request_id = @requestId AND status = 'pending' AND hold_until IS @expected`
      )
      .run({ requestId, expected, to: extension.to, at: extension.at, entry: JSON.stringify(extension) });
    expectRows(requestId, result.changes, rows);
    return getBookingById(requestId)!;
  })();
}

/** Заметка персонала — одна на заявку, пишется во все строки */
export function updateRequestNote(requestId: number, internalNote: string, now: Date = new Date()): BookingRecord | undefined {
  db.prepare("UPDATE bookings SET internal_note = ?, updated_at = ? WHERE request_id = ?").run(
    internalNote,
    toSqliteTimestamp(now),
    requestId
  );
  return getBookingById(requestId);
}

/** Поля заявки, которые меняет правка: даты и контакты */
export interface RequestDetailsFields {
  checkIn: string;
  checkOut: string;
  guestName: string;
  contact: string;
  contactEmail?: string | null;
}

/**
 * Переписать состав заявки: номер i ложится в i-ю строку по порядку id, лишние строки
 * удаляются, недостающие вставляются. Якорь не удаляется никогда: убрали номер 1 — в якорь
 * ложится следующий (суммы номеров решает вызывающий, lib/requestWrites.ts). Письма удаляемых
 * строк переносятся на якорь — история писем заявки не теряется. Новые строки получают поля
 * заявки якоря: статус, срок и историю удержания, источник, заметку, моменты (удержание при
 * этом не продлевается — правило 3 CLAUDE.md). Даты и контакты пишутся во все строки.
 *
 * Проверки (занятость, можно ли менять состав) — у вызывающего, в той же транзакции.
 */
export function replaceRequestRooms(
  requestId: number,
  details: RequestDetailsFields,
  rooms: PricedRoom[],
  now: Date = new Date()
): BookingRecord {
  if (rooms.length === 0) throw new Error("Заявка без номеров");

  return db.transaction(() => {
    const existing = getRequestRows(requestId);
    if (existing.length === 0 || existing[0].id !== requestId) throw new RequestChangedError(requestId);
    const moment = toSqliteTimestamp(now);
    // Контакт в заявке исправили — заявка переходит к гостю с этим контактом
    const guestId = upsertGuest(db, { fullName: details.guestName, contact: details.contact });

    const update = db.prepare(
      `UPDATE bookings SET
         room_id = @roomId, guests = @guests, children = @children, upsell_ids = @upsellIds,
         total_price = @totalPrice, updated_at = @moment
       WHERE id = @id`
    );
    rooms.slice(0, existing.length).forEach((room, index) => {
      update.run({
        id: existing[index].id,
        roomId: room.roomId,
        guests: room.guests,
        children: room.children ?? null,
        upsellIds: JSON.stringify(room.upsellIds),
        totalPrice: room.totalPrice,
        moment,
      });
    });

    const moveEmails = db.prepare("UPDATE guest_emails SET booking_id = ? WHERE booking_id = ?");
    const remove = db.prepare("DELETE FROM bookings WHERE id = ? AND id <> request_id");
    for (const row of existing.slice(rooms.length)) {
      moveEmails.run(requestId, row.id);
      remove.run(row.id);
    }

    const insert = db.prepare(
      `INSERT INTO bookings
         (room_id, check_in, check_out, guests, children, upsell_ids, guest_name, contact,
          contact_email, total_price, status, source, internal_note, guest_id, guest_token,
          notified_telegram, notified_email, created_at, hold_until, hold_extensions, updated_at,
          confirmed_at, checked_in_at, checked_out_at, closed_at, closed_from, request_id)
       SELECT @roomId, check_in, check_out, @guests, @children, @upsellIds, guest_name, contact,
          contact_email, @totalPrice, status, source, internal_note, guest_id, @guestToken,
          notified_telegram, notified_email, created_at, hold_until, hold_extensions, @moment,
          confirmed_at, checked_in_at, checked_out_at, closed_at, closed_from, request_id
       FROM bookings WHERE id = @requestId`
    );
    for (const room of rooms.slice(existing.length)) {
      insert.run({
        requestId,
        roomId: room.roomId,
        guests: room.guests,
        children: room.children ?? null,
        upsellIds: JSON.stringify(room.upsellIds),
        totalPrice: room.totalPrice,
        guestToken: createGuestToken(),
        moment,
      });
    }

    db.prepare(
      `UPDATE bookings SET
         check_in = @checkIn, check_out = @checkOut, guest_name = @guestName, contact = @contact,
         contact_email = @contactEmail, guest_id = @guestId, updated_at = @moment
       WHERE request_id = @requestId`
    ).run({
      ...details,
      // Гость ошибся в адресе и позвонил — администратор исправляет его здесь, и следующее
      // письмо уходит уже на верный: письма собираются по записи в момент отправки
      contactEmail: details.contactEmail || null,
      guestId,
      moment,
      requestId,
    });

    return getBookingById(requestId)!;
  })();
}

/**
 * История гостя: все его заявки, включая отменённые, — сначала самые поздние заезды. Строка-якорь
 * на заявку, с агрегатами по всем её номерам (задача 11, этап 2).
 */
export function findBookingsByGuest(guestId: number): RequestSummary[] {
  const rows = db
    .prepare(
      `SELECT *${REQUEST_AGGREGATES_SQL} FROM bookings
       WHERE guest_id = ? AND id = request_id ORDER BY check_in DESC, id DESC`
    )
    .all(guestId) as RequestSummaryRow[];
  return rows.map(rowToSummary);
}

/** Письмо администратору о новой заявке ушло. Второго канала нет — см. lib/notifications/index.ts */
export function markAdminEmailNotified(requestId: number): void {
  db.prepare("UPDATE bookings SET notified_email = 1 WHERE request_id = ?").run(requestId);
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

/**
 * Цифры дашборда отдельными COUNT-запросами — без загрузки всех броней в память. Заезды, выезды
 * и новые заявки считаются заявками (строки-якоря), «Свободно номеров» — по строкам-номерам.
 */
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
      `SELECT COUNT(*) AS n FROM bookings WHERE id = request_id AND check_in = ? AND status IN (${placeholders(ARRIVAL_STATUSES)})`,
      date,
      ...ARRIVAL_STATUSES
    ),
    departures: count(
      `SELECT COUNT(*) AS n FROM bookings WHERE id = request_id AND check_out = ? AND status IN (${placeholders(DEPARTURE_STATUSES)})`,
      date,
      ...DEPARTURE_STATUSES
    ),
    newRequests: count("SELECT COUNT(*) AS n FROM bookings WHERE id = request_id AND status = 'pending'"),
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

/**
 * Последние заявки, ждущие ответа, — для тоста и полосы обновления (задача 7). id по убыванию;
 * id — номер заявки (строка-якорь, задача 11). roomsCount — сколько номеров в заявке (этап 2),
 * тост о новой заявке называет их число, если их больше одного.
 */
export function recentPendingSummaries(
  limit: number
): (Pick<BookingRecord, "id" | "guestName" | "checkIn" | "checkOut"> & { roomsCount: number })[] {
  const rows = db
    .prepare(
      `SELECT id, guest_name, check_in, check_out,
         (SELECT COUNT(*) FROM bookings rr WHERE rr.request_id = bookings.request_id) AS rooms_count
       FROM bookings
       WHERE id = request_id AND status = 'pending' ORDER BY id DESC LIMIT ?`
    )
    .all(limit) as { id: number; guest_name: string; check_in: string; check_out: string; rooms_count: number }[];
  return rows.map((r) => ({
    id: r.id,
    guestName: r.guest_name,
    checkIn: r.check_in,
    checkOut: r.check_out,
    roomsCount: r.rooms_count,
  }));
}

/**
 * Максимальный id среди заявок, ждущих ответа, — курсор «докуда всё уже учли» (задача 7). Не
 * зависит от смены статуса: если заявку подтвердили, из подсчёта она уходит, но её id уже был
 * учтён раньше — это осознанно, см. PANORAMA-FEEDBACK-PLAN.md, задача 7.
 */
export function latestPendingId(): number {
  const row = db.prepare("SELECT MAX(id) AS id FROM bookings WHERE id = request_id AND status = 'pending'").get() as {
    id: number | null;
  };
  return row.id ?? 0;
}
