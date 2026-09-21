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
}): void {
  db.prepare(
    `INSERT INTO guest_emails (booking_id, kind, outcome, address)
     VALUES (@bookingId, @kind, @outcome, @address)`
  ).run(entry);
}

/** Письма по заявке — в порядке отправки, как их читал бы гость */
export function findGuestEmails(bookingId: number): GuestEmailLog[] {
  const rows = db
    .prepare("SELECT * FROM guest_emails WHERE booking_id = ? ORDER BY id")
    .all(bookingId) as GuestEmailRow[];
  return rows.map(rowToRecord);
}
