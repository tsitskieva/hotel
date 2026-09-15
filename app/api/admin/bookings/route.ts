import { NextResponse } from "next/server";
import { requireSession } from "@/lib/auth/requireSession";
import { listBookings } from "@/lib/db/bookings";

export async function GET() {
  const session = await requireSession();
  if (!session) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const bookings = listBookings();
  return NextResponse.json({ bookings });
}
