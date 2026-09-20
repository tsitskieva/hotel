import { NextRequest, NextResponse } from "next/server";
import { getBookedRanges } from "@/lib/db/bookings";
import { getRoomById } from "@/lib/rooms";

export async function GET(request: NextRequest) {
  const roomId = request.nextUrl.searchParams.get("roomId");

  const room = roomId ? getRoomById(roomId) : undefined;
  if (!room || !room.isActive) {
    return NextResponse.json({ error: "unknown_room" }, { status: 400 });
  }

  const bookedRanges = getBookedRanges(room.id);
  return NextResponse.json({ bookedRanges });
}
