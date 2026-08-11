import { NextRequest, NextResponse } from "next/server";
import { siteConfig } from "@/config/site.config";
import { getBookedRanges } from "@/lib/db/bookings";

export async function GET(request: NextRequest) {
  const roomId = request.nextUrl.searchParams.get("roomId");

  if (!roomId || !siteConfig.rooms.some((r) => r.id === roomId)) {
    return NextResponse.json({ error: "unknown_room" }, { status: 400 });
  }

  const bookedRanges = getBookedRanges(roomId);
  return NextResponse.json({ bookedRanges });
}
