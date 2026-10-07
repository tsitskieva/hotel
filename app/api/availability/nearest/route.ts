import { NextRequest, NextResponse } from "next/server";
import { MAX_STAY_NIGHTS } from "@/lib/availability";
import { findNearestStays } from "@/lib/nearestStays";
import { nightsBetween } from "@/lib/pricing";
import { getRoomById } from "@/lib/rooms";
import { nearestStaysQuerySchema } from "@/lib/validation";

/**
 * Ближайшие свободные даты той же длины (lib/nearestStays.ts). Всё, что пришло из браузера,
 * проверяется здесь: даты, срок, число гостей (необязательное), категория. Ответ — предварительное наличие,
 * как и у /api/availability; окончательно решает проверка при отправке заявки.
 */
export async function GET(request: NextRequest) {
  const parsed = nearestStaysQuerySchema.safeParse(Object.fromEntries(request.nextUrl.searchParams));
  if (!parsed.success) {
    return NextResponse.json({ error: "invalid_input", details: parsed.error.flatten() }, { status: 400 });
  }

  const { checkIn, checkOut, guests, roomId } = parsed.data;
  if (nightsBetween(checkIn, checkOut) > MAX_STAY_NIGHTS) {
    return NextResponse.json({ error: "invalid_dates" }, { status: 400 });
  }

  if (roomId) {
    const room = getRoomById(roomId);
    if (!room) return NextResponse.json({ error: "unknown_room" }, { status: 400 });
    if (!room.isActive) return NextResponse.json({ error: "room_inactive" }, { status: 404 });
  }

  return NextResponse.json(findNearestStays({ checkIn, checkOut, guests: guests ?? null, roomId }));
}
