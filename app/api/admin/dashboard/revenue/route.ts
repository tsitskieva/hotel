import { NextRequest, NextResponse } from "next/server";
import { requireSession } from "@/lib/auth/requireSession";
import { sumRevenue } from "@/lib/db/bookings";
import { hotelToday, shiftDays } from "@/lib/dates";

type Period = "today" | "7d" | "30d" | "month";

/**
 * Границы периода — календарные даты по времени отеля, арифметика по строкам.
 * `to` не включается: `sumRevenue` берёт заезды в [from, to).
 */
function rangeFor(period: Period): { from: string; to: string } {
  const today = hotelToday();
  const to = shiftDays(today, 1);

  if (period === "7d") return { from: shiftDays(today, -6), to };
  if (period === "30d") return { from: shiftDays(today, -29), to };
  // Месяц — с первого числа текущего месяца отеля
  if (period === "month") return { from: `${today.slice(0, 7)}-01`, to };
  return { from: today, to };
}

export async function GET(request: NextRequest) {
  const session = await requireSession();
  if (!session) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const periodParam = request.nextUrl.searchParams.get("period");
  const period: Period =
    periodParam === "7d" || periodParam === "30d" || periodParam === "month" ? periodParam : "today";

  const { from, to } = rangeFor(period);
  const total = sumRevenue(from, to);

  return NextResponse.json({ total, period });
}
