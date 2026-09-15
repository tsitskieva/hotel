import type { BookingRecord, Room } from "@/types";

const BLOCKING_STATUSES: BookingRecord["status"][] = ["confirmed", "pending"];

function overlapsDate(checkIn: string, checkOut: string, date: string): boolean {
  return checkIn <= date && date < checkOut;
}

/**
 * Сколько номеров свободно в ночь на `date`, суммарно по всем типам — unitsCount минус занятые
 * брони каждого типа, с нижней границей 0 на случай оверлапа сверх unitsCount
 * (см. lib/chessboard.ts, где такой конфликт визуализируется явно, а не прячется).
 * Дату передаёт вызывающий: все цифры дашборда считаются от одного и того же «сегодня».
 */
export function computeFreeUnitsOn(rooms: Room[], bookings: BookingRecord[], date: string): number {
  return rooms.reduce((sum, room) => {
    const occupied = bookings.filter(
      (b) =>
        b.roomId === room.id &&
        BLOCKING_STATUSES.includes(b.status) &&
        overlapsDate(b.checkIn, b.checkOut, date)
    ).length;

    return sum + Math.max(0, room.unitsCount - occupied);
  }, 0);
}
