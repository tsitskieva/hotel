import { NextRequest, NextResponse } from "next/server";
import { bookingWindow } from "@/lib/availability";
import { categoryAvailability, stayDatesBlocker } from "@/lib/bookingQuote";
import { stayAvailabilityQuerySchema } from "@/lib/validation";

/**
 * Наличие каждой категории в продаже на даты — для страницы заявки (задача 11): сколько номеров
 * свободно на весь срок и сколько их всего. Даты проверяются так же, как у заявки с сайта
 * (срок, прошлое, горизонт): на даты, которые заявка отклонит, ручка не отвечает «свободно».
 * Ответ — предварительное наличие; окончательно решает проверка при отправке заявки, и
 * её отказ называет нехватки (`shortages`) в тех же числах.
 */
export async function GET(request: NextRequest) {
  const parsed = stayAvailabilityQuerySchema.safeParse(Object.fromEntries(request.nextUrl.searchParams));
  if (!parsed.success) {
    return NextResponse.json({ error: "invalid_input", details: parsed.error.flatten() }, { status: 400 });
  }

  const { checkIn, checkOut } = parsed.data;
  const now = new Date();
  const blocker = stayDatesBlocker({ checkIn, checkOut }, bookingWindow(now));
  if (blocker) return NextResponse.json({ error: blocker }, { status: 400 });

  return NextResponse.json({ checkIn, checkOut, rooms: categoryAvailability(checkIn, checkOut, { now }) });
}
