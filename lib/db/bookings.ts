import { db } from "@/lib/db";
import type { BookingInput, BookingRecord, BookingStatus, DateRange } from "@/types";

interface BookingRow {
  id: number;
  room_id: string;
  check_in: string;
  check_out: string;
  guests: number;
  upsell_ids: string;
  guest_name: string;
  contact_type: "phone" | "telegram";
  contact: string;
  total_price: number;
  status: BookingStatus;
  notified_telegram: number;
  notified_email: number;
  created_at: string;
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
    contactType: row.contact_type,
    contact: row.contact,
    totalPrice: row.total_price,
    status: row.status,
    notifiedTelegram: Boolean(row.notified_telegram),
    notifiedEmail: Boolean(row.notified_email),
    createdAt: row.created_at,
  };
}

export function createBooking(
  input: BookingInput & { totalPrice: number; status: BookingStatus }
): BookingRecord {
  const stmt = db.prepare(`
    INSERT INTO bookings
      (room_id, check_in, check_out, guests, upsell_ids, guest_name, contact_type, contact, total_price, status)
    VALUES
      (@roomId, @checkIn, @checkOut, @guests, @upsellIds, @guestName, @contactType, @contact, @totalPrice, @status)
  `);

  const result = stmt.run({
    roomId: input.roomId,
    checkIn: input.checkIn,
    checkOut: input.checkOut,
    guests: input.guests,
    upsellIds: JSON.stringify(input.upsellIds),
    guestName: input.guestName,
    contactType: input.contactType,
    contact: input.contact,
    totalPrice: input.totalPrice,
    status: input.status,
  });

  return getBookingById(Number(result.lastInsertRowid))!;
}

export function getBookingById(id: number): BookingRecord | undefined {
  const row = db.prepare("SELECT * FROM bookings WHERE id = ?").get(id) as BookingRow | undefined;
  return row ? rowToRecord(row) : undefined;
}

export function listBookings(): BookingRecord[] {
  const rows = db.prepare("SELECT * FROM bookings ORDER BY created_at DESC").all() as BookingRow[];
  return rows.map(rowToRecord);
}

/** Занятые диапазоны для номера: confirmed и pending блокируют календарь, cancelled — нет. */
export function getBookedRanges(roomId: string): DateRange[] {
  const rows = db
    .prepare(
      `SELECT check_in, check_out FROM bookings
       WHERE room_id = ? AND status IN ('confirmed', 'pending')`
    )
    .all(roomId) as { check_in: string; check_out: string }[];

  return rows.map((r) => ({ checkIn: r.check_in, checkOut: r.check_out }));
}

export function updateBookingStatus(id: number, status: BookingStatus): BookingRecord | undefined {
  db.prepare("UPDATE bookings SET status = ? WHERE id = ?").run(status, id);
  return getBookingById(id);
}

export function markNotified(id: number, channel: "telegram" | "email"): void {
  const column = channel === "telegram" ? "notified_telegram" : "notified_email";
  db.prepare(`UPDATE bookings SET ${column} = 1 WHERE id = ?`).run(id);
}

/** Доход за период — подтверждённые брони, заезд которых попадает в диапазон [from, to). */
export function sumRevenue(from: string, to: string): number {
  const row = db
    .prepare(
      `SELECT COALESCE(SUM(total_price), 0) as total FROM bookings
       WHERE status = 'confirmed' AND check_in >= ? AND check_in < ?`
    )
    .get(from, to) as { total: number };

  return row.total;
}
