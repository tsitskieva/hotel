import { NextResponse } from "next/server";
import { getBookingByGuestToken } from "@/lib/db/bookings";
import { guestLinkValid } from "@/lib/guestLink";
import { isActiveForGuest } from "@/lib/guestStatus";

/**
 * Жива ли ещё заявка, запомненная в браузере гостя (раздел 9, напоминание при следующем
 * заходе). Статус меняет администратор, и браузер об этом не знает — спросить можно только
 * сервер.
 *
 * Ответ намеренно беден: номер заявки и ничего больше. Всё остальное гость видит на самой
 * странице, а этот адрес отвечает без всякой ссылки — незачем отдавать в него имя, телефон
 * и даты поездки.
 *
 * Неверный токен, просроченная ссылка и закрытая заявка отвечают одинаково — пустым 404.
 * Иначе по ответу можно было бы перебором выяснять, какие заявки существуют.
 */

export const dynamic = "force-dynamic";

export async function GET(_request: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const booking = getBookingByGuestToken(token);

  if (!booking || !guestLinkValid(booking) || !isActiveForGuest(booking.status)) {
    return new NextResponse(null, { status: 404 });
  }

  // Номер заявки, а не строки: у заявки на несколько номеров токен есть у каждой строки (задача 11)
  return NextResponse.json({ id: booking.requestId });
}
