import type Database from "better-sqlite3";
import { db } from "@/lib/db";
import { REVENUE_STATUSES, STAY_STATUSES } from "@/lib/bookingLifecycle";
import { toISODate } from "@/lib/dates";
import { escapeLike, placeholders } from "@/lib/db/sql";
import { normalizeContact } from "@/lib/guests";
import type { BookingStatus, ContactType, GuestWithStats } from "@/types";

interface GuestStatsRow {
  id: number;
  full_name: string;
  contact_type: ContactType;
  contact: string;
  notes: string;
  created_at: string;
  updated_at: string | null;
  bookings_count: number;
  stays_count: number | null;
  revenue: number | null;
  last_request_at: string | null;
  next_check_in: string | null;
}

function rowToGuest(row: GuestStatsRow): GuestWithStats {
  return {
    id: row.id,
    fullName: row.full_name,
    contactType: row.contact_type,
    contact: row.contact,
    notes: row.notes,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    bookingsCount: row.bookings_count,
    staysCount: row.stays_count ?? 0,
    revenue: row.revenue ?? 0,
    lastRequestAt: row.last_request_at,
    nextCheckIn: row.next_check_in,
  };
}

/**
 * Находит гостя по контакту или создаёт его; имя и написание контакта обновляются на те, что в
 * записываемой брони. Возвращает id гостя.
 *
 * Соединение передаётся параметром: функция вызывается и из миграции во время инициализации
 * самого singleton'а lib/db (как ensureAdminSeeded в lib/db/users.ts).
 */
export function upsertGuest(
  database: Database.Database,
  guest: { fullName: string; contactType: ContactType; contact: string }
): number {
  const row = database
    .prepare(
      `INSERT INTO guests (full_name, contact_type, contact, contact_key)
       VALUES (@fullName, @contactType, @contact, @contactKey)
       ON CONFLICT (contact_type, contact_key) DO UPDATE SET
         full_name = excluded.full_name,
         contact = excluded.contact,
         updated_at = datetime('now')
       RETURNING id`
    )
    .get({ ...guest, contactKey: normalizeContact(guest.contactType, guest.contact) }) as { id: number };
  return row.id;
}

/**
 * Заезд, который ещё состоится: гость оставил заявку или бронь подтверждена, но он пока
 * не приехал. Заехавший в этот счёт не идёт — его заезд уже позади. Отдельное правило,
 * не пересекается ни с занятостью номера, ни с фильтром «В работе».
 */
const UPCOMING_ARRIVAL_STATUSES: readonly BookingStatus[] = ["pending", "confirmed"];

/**
 * Сводка по броням гостя одним запросом: без загрузки броней в память.
 * Параметры позиционные — порядок групп статусов здесь и в statsParams обязан совпадать.
 */
function statsSelect(): string {
  return `SELECT g.*,
      COUNT(b.id) AS bookings_count,
      SUM(CASE WHEN b.status IN (${placeholders(STAY_STATUSES)}) THEN 1 ELSE 0 END) AS stays_count,
      SUM(CASE WHEN b.status IN (${placeholders(REVENUE_STATUSES)}) THEN b.total_price ELSE 0 END) AS revenue,
      MAX(b.created_at) AS last_request_at,
      MIN(CASE WHEN b.status IN (${placeholders(UPCOMING_ARRIVAL_STATUSES)}) AND b.check_in >= ? THEN b.check_in END) AS next_check_in
    FROM guests g`;
}

const statsParams = (today: string) => [
  ...STAY_STATUSES,
  ...REVENUE_STATUSES,
  ...UPCOMING_ARRIVAL_STATUSES,
  today,
];

export interface GuestFilters {
  /** Имя, телефон или Telegram */
  query?: string;
  /** Только гости, обращавшиеся больше одного раза */
  repeatOnly?: boolean;
}

/** Список гостей с бронями: сначала те, кто обращался последним */
export function findGuests(
  filters: GuestFilters,
  { limit, offset, today }: { limit: number; offset: number; today: string }
): { guests: GuestWithStats[]; total: number } {
  const conditions: string[] = [];
  const params: unknown[] = [];

  const query = filters.query?.trim();
  if (query) {
    const text = `%${escapeLike(query.toLocaleLowerCase("ru-RU"))}%`;
    const matches = ["casefold(g.full_name) LIKE ? ESCAPE '\\'", "casefold(g.contact) LIKE ? ESCAPE '\\'"];
    params.push(text, text);
    // Телефон в любом написании: ключ хранится цифрами, как и нормализованный запрос
    if (query.replace(/\D/g, "").length >= 3) {
      matches.push("(g.contact_type = 'phone' AND g.contact_key LIKE ?)");
      params.push(`%${normalizeContact("phone", query)}%`);
    }
    conditions.push(`(${matches.join(" OR ")})`);
  }

  const where = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
  // INNER JOIN: гость без единой брони (контакт в брони исправили) в списке не нужен
  const grouped = `${statsSelect()} JOIN bookings b ON b.guest_id = g.id ${where}
    GROUP BY g.id HAVING COUNT(b.id) > ?`;
  const groupedParams = [...statsParams(today), ...params, filters.repeatOnly ? 1 : 0];

  const { total } = db.prepare(`SELECT COUNT(*) AS total FROM (${grouped})`).get(...groupedParams) as {
    total: number;
  };
  const rows = db
    .prepare(`${grouped} ORDER BY last_request_at DESC, g.id DESC LIMIT ? OFFSET ?`)
    .all(...groupedParams, limit, offset) as GuestStatsRow[];

  return { guests: rows.map(rowToGuest), total };
}

export function getGuestById(id: number, today: string): GuestWithStats | undefined {
  const row = db
    .prepare(`${statsSelect()} LEFT JOIN bookings b ON b.guest_id = g.id WHERE g.id = ? GROUP BY g.id`)
    .get(...statsParams(today), id) as GuestStatsRow | undefined;
  return row ? rowToGuest(row) : undefined;
}

export function updateGuestNotes(id: number, notes: string): GuestWithStats | undefined {
  db.prepare("UPDATE guests SET notes = ?, updated_at = datetime('now') WHERE id = ?").run(notes, id);
  return getGuestById(id, toISODate(new Date()));
}
