import { NextRequest, NextResponse } from "next/server";
import { getBookedRanges } from "@/lib/db/bookings";
import { getRoomById } from "@/lib/rooms";

export async function GET(request: NextRequest) {
  const roomId = request.nextUrl.searchParams.get("roomId");

  const room = roomId ? getRoomById(roomId) : undefined;
  if (!room) {
    return NextResponse.json({ error: "unknown_room" }, { status: 400 });
  }
  // Снятая с продажи категория — не ошибка запроса: страница гостя загрузилась, пока она
  // продавалась. Свой код, чтобы форма назвала причину, а не «не удалось проверить занятость».
  if (!room.isActive) {
    return NextResponse.json({ error: "room_inactive" }, { status: 404 });
  }

  const bookedRanges = getBookedRanges(room.id);
  return NextResponse.json({ bookedRanges });
}
