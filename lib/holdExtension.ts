import { quoteStay } from "@/lib/bookingQuote";
import { hotelInstant, toSqliteTimestamp } from "@/lib/dates";
import { db } from "@/lib/db";
import { getBookingById, setRequestHold } from "@/lib/db/bookings";
import { holdExtensionBlocker, type HoldExtensionBlocker } from "@/lib/roomHold";
import type { BookingRecord } from "@/types";

/**
 * Продление удержания номера администратором (задача 6 плана правок, раздел 9.1 файла
 * состояния). Правило срока — lib/roomHold.ts; здесь — порядок шагов, от которого зависит,
 * что продление никогда не создаёт перебронирования.
 *
 * Чтение заявки, проверки, проверка занятости и запись — один синхронный кусок без await,
 * как у заявки с сайта, ручной брони и подтверждения: в одном процессе Node его не разрежет
 * никакой другой запрос (условие одного процесса — раздел 9.1). Транзакция IMMEDIATE сверх
 * того делает запись атомарной и берёт блокировку записи сразу — дешёвая страховка, но не
 * замена условию: остальные пути записи такой блокировки не берут.
 *
 * Занятость проверяется при любом продлении, и истёкшего срока, и действующего: у действующего
 * она сойдётся всегда, если в базе нет уже случившегося перебронирования, — а если есть, молча
 * продлевать его нельзя.
 */

export type HoldExtensionError =
  | "not_found"
  | "status_changed"
  | "hold_changed"
  | "room_taken"
  | HoldExtensionBlocker;

export type HoldExtensionResult =
  | { ok: true; booking: BookingRecord }
  | { ok: false; error: HoldExtensionError };

/** «ЧЧ:ММ» из поля времени → момент отеля на эту дату. null — строка не время. */
export function holdMomentFromInput(date: string, time: string): Date | null {
  const match = /^(\d{2}):(\d{2})$/.exec(time);
  if (!match) return null;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (hour > 23 || minute > 59) return null;
  return hotelInstant(date, hour, minute);
}

export function extendRequestHold(
  id: number,
  {
    expectedHoldUntil,
    until,
    now = new Date(),
  }: {
    /** Срок, который администратор видел, открывая форму: вторая вкладка не перезапишет первую */
    expectedHoldUntil: string | null;
    until: Date;
    /** Момент проверки; задаётся явно только проверочными скриптами */
    now?: Date;
  }
): HoldExtensionResult {
  const run = db.transaction((): HoldExtensionResult => {
    const booking = getBookingById(id);
    if (!booking) return { ok: false, error: "not_found" };
    if (booking.status !== "pending") return { ok: false, error: "status_changed" };
    if (booking.holdUntil !== expectedHoldUntil) return { ok: false, error: "hold_changed" };

    const blocker = holdExtensionBlocker(booking, until, now);
    if (blocker) return { ok: false, error: blocker };

    // Та же проверка, что при подтверждении: своя заявка исключена, снятая с продажи категория
    // не мешает, отказ — только по занятости. Прочие отказы (вместимость, услуги) к продлению
    // не относятся: оно не меняет ни состав заявки, ни её даты.
    const quote = quoteStay(booking, { excludeBookingId: id, requireActive: false, now });
    if (!quote.ok && quote.error === "unavailable") return { ok: false, error: "room_taken" };

    const updated = setRequestHold(id, booking.holdUntil, {
      at: toSqliteTimestamp(now),
      from: booking.holdUntil,
      to: toSqliteTimestamp(until),
    });
    // Условие UPDATE повторяет проверки выше; внутри транзакции расхождения быть не может,
    // но если оно всё же случится — это «заявку изменили», а не молчаливый успех
    return updated ? { ok: true, booking: updated } : { ok: false, error: "status_changed" };
  });

  return run.immediate();
}
