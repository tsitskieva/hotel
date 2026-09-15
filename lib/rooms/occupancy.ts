import type { BookingRecord, Room } from "@/types";

const BLOCKING_STATUSES: BookingRecord["status"][] = ["confirmed", "pending"];

function overlapsDate(checkIn: string, checkOut: string, date: string): boolean {
  return checkIn <= date && date < checkOut;
}

/**
 * Сколько номеров свободно прямо сейчас, суммарно по всем типам — unitsCount минус занятые
 * сегодня брони каждого типа, с нижней границей 0 на случай оверлапа сверх unitsCount
 * (см. lib/chessboard.ts, где такой конфликт визуализируется явно, а не прячется).
 */
export function computeFreeUnitsToday(rooms: Room[], bookings: BookingRecord[]): number {
  const today = new Date().toISOString().slice(0, 10);

  return rooms.reduce((sum, room) => {
    const occupied = bookings.filter(
      (b) =>
        b.roomId === room.id &&
        BLOCKING_STATUSES.includes(b.status) &&
        overlapsDate(b.checkIn, b.checkOut, today)
    ).length;

    return sum + Math.max(0, room.unitsCount - occupied);
  }, 0);
}
