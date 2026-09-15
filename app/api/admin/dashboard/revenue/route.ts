import { NextRequest, NextResponse } from "next/server";
import { requireSession } from "@/lib/auth/requireSession";
import { sumRevenue } from "@/lib/db/bookings";
import { toISODate } from "@/lib/dates";

type Period = "today" | "7d" | "30d" | "month";

function rangeFor(period: Period): { from: string; to: string } {
  const now = new Date();
  const toDate = new Date(now);
  toDate.setDate(toDate.getDate() + 1);
  const to = toISODate(toDate);

  const fromDate = new Date(now);
  if (period === "today") {
    // from остаётся сегодняшним днём
  } else if (period === "7d") {
    fromDate.setDate(fromDate.getDate() - 6);
  } else if (period === "30d") {
    fromDate.setDate(fromDate.getDate() - 29);
  } else {
    fromDate.setDate(1);
  }

  return { from: toISODate(fromDate), to };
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
