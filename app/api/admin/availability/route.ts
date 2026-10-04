import { NextRequest, NextResponse } from "next/server";
import { requireSession } from "@/lib/auth/requireSession";
import { freeUnitsForStay } from "@/lib/availability";
import { MAX_STAY_NIGHTS } from "@/lib/bookingQuote";
import { getBookedRanges, resolveRequestId } from "@/lib/db/bookings";
import { nightsBetween } from "@/lib/pricing";
import { getRooms } from "@/lib/rooms";

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Сколько номеров каждого типа свободно на весь период — для формы брони в админке.
 * В отличие от публичного /api/availability считает на сервере и отдаёт готовое число.
 */
export async function GET(request: NextRequest) {
  const session = await requireSession();
  if (!session) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const params = request.nextUrl.searchParams;
  const checkIn = params.get("checkIn") ?? "";
  const checkOut = params.get("checkOut") ?? "";
  const excludeId = Number(params.get("excludeId"));

  if (
    !ISO_DATE.test(checkIn) ||
    !ISO_DATE.test(checkOut) ||
    checkIn >= checkOut ||
    nightsBetween(checkIn, checkOut) > MAX_STAY_NIGHTS
  ) {
    return NextResponse.json({ error: "invalid_dates" }, { status: 400 });
  }

  // Правка заявки: её номера не конкурируют с ней самой. excludeId — любая строка заявки
  // (задача 11), из занятости исключается вся заявка
  const excludeRequestId =
    Number.isInteger(excludeId) && excludeId > 0 ? resolveRequestId(excludeId) : undefined;

  const rooms = getRooms().map((room) => ({
    roomId: room.id,
    unitsCount: room.unitsCount,
    free: freeUnitsForStay(
      getBookedRanges(room.id, { excludeRequestId }),
      room.unitsCount,
      checkIn,
      checkOut
    ),
  }));

  return NextResponse.json({ rooms });
}
