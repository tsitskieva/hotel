import { NextResponse } from "next/server";
import { listBookings } from "@/lib/db/bookings";

export async function GET() {
  const bookings = listBookings();
  return NextResponse.json({ bookings });
}
