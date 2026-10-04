import { db } from "@/lib/db";
import type { GuestEmailKind, GuestEmailLog, GuestEmailOutcome } from "@/types";

/**
 * История писем гостю — раздел 9 файла состояния.
 *
 * Пишется строка на каждую попытку, включая неудачную и пропущенную: администратор должен
 * видеть в карточке, дошло ли письмо, а не выяснять это у гостя. Молчание здесь читалось бы
 * как «письма не было», и отличить его от «письмо потерялось» было бы нечем.
 */

interface GuestEmailRow {
  id: number;
  booking_id: number;
  kind: GuestEmailKind;
  outcome: GuestEmailOutcome;
  address: string;
  created_at: string;
}

function rowToRecord(row: GuestEmailRow): GuestEmailLog {
  return {
    id: row.id,
    bookingId: row.booking_id,
    kind: row.kind,
    outcome: row.outcome,
    address: row.address,
    createdAt: row.created_at,
  };
}

export function logGuestEmail(entry: {
  bookingId: number;
  kind: GuestEmailKind;
  outcome: GuestEmailOutcome;
  address: string;
  /** Не задано — берётся datetime('now'), как раньше. Нужно только сид-скрипту (scripts/
   *  seed.ts): без него вся история демо-писем датировалась бы моментом запуска сида,
   *  а не временем самой заявки. */
  createdAt?: string;
}): void {
  db.prepare(
    `INSERT INTO guest_emails (booking_id, kind, outcome, address, created_at)
     VALUES (@bookingId, @kind, @outcome, @address, COALESCE(@createdAt, datetime('now')))`
  ).run({ ...entry, createdAt: entry.createdAt ?? null });
}

/**
 * Письма по заявке — в порядке отправки, как их читал бы гость. Пишутся на якорь, но берутся со
 * всех строк заявки (задача 11): после отката старый код мог отправить письмо по второй строке.
 */
export function findGuestEmails(requestId: number): GuestEmailLog[] {
  const rows = db
    .prepare(
      `SELECT * FROM guest_emails
       WHERE booking_id IN (SELECT id FROM bookings WHERE request_id = ?) ORDER BY id`
    )
    .all(requestId) as GuestEmailRow[];
  return rows.map(rowToRecord);
}
