import { requestShortages, type Shortage } from "@/lib/bookingQuote";
import { hotelInstant, toSqliteTimestamp } from "@/lib/dates";
import { db } from "@/lib/db";
import { RequestChangedError, getRequestRows, resolveRequestId, setRequestHold } from "@/lib/db/bookings";
import { holdExtensionBlocker, type HoldExtensionBlocker } from "@/lib/roomHold";
import type { BookingRecord } from "@/types";

/**
 * Продление удержания номера администратором (задача 6 плана правок, раздел 9.1 файла
 * состояния). Правило срока — lib/roomHold.ts; здесь — порядок шагов, от которого зависит,
 * что продление никогда не создаёт перебронирования.
 *
 * Чтение заявки, проверки, проверка занятости и запись — один синхронный кусок без await в
 * транзакции IMMEDIATE, как у заявки с сайта, ручной брони, подтверждения и правки
 * (lib/requestWrites.ts, раздел 9.1). Продлевается вся заявка (задача 11): срок один на все её
 * номера, занятость проверяется по всем номерам, запись — во все строки.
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
  /** `shortages` — только у room_taken: каких категорий не хватило */
  | { ok: false; error: HoldExtensionError; shortages?: Shortage[] };

/** «ЧЧ:ММ» из поля времени → момент отеля на эту дату. null — строка не время. */
export function holdMomentFromInput(date: string, time: string): Date | null {
  const match = /^(\d{2}):(\d{2})$/.exec(time);
  if (!match) return null;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (hour > 23 || minute > 59) return null;
  return hotelInstant(date, hour, minute);
}

/** id — любая строка заявки */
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
    const requestId = resolveRequestId(id);
    if (requestId === undefined) return { ok: false, error: "not_found" };
    const rows = getRequestRows(requestId);
    const booking = rows[0];
    if (booking.status !== "pending") return { ok: false, error: "status_changed" };
    if (booking.holdUntil !== expectedHoldUntil) return { ok: false, error: "hold_changed" };

    const blocker = holdExtensionBlocker(booking, until, now);
    if (blocker) return { ok: false, error: blocker };

    // Та же проверка, что при подтверждении: своя заявка исключена, отказ — только по
    // занятости. Прочие отказы (снятая категория, вместимость, услуги) к продлению не относятся:
    // оно не меняет ни состав заявки, ни её даты, — и занятость проверяется независимо от них
    // (lib/requestWrites.ts, transitionRequest).
    const shortages = requestShortages(
      { checkIn: booking.checkIn, checkOut: booking.checkOut, rooms: rows },
      { excludeRequestId: requestId, now }
    );
    if (shortages.length > 0) return { ok: false, error: "room_taken", shortages };

    try {
      const updated = setRequestHold(requestId, rows.length, booking.holdUntil, {
        at: toSqliteTimestamp(now),
        from: booking.holdUntil,
        to: toSqliteTimestamp(until),
      });
      return { ok: true, booking: updated };
    } catch (error) {
      // Условие UPDATE повторяет проверки выше; внутри транзакции расхождения быть не может,
      // но если оно всё же случится — это «заявку изменили», а не молчаливый успех
      if (error instanceof RequestChangedError) return { ok: false, error: "status_changed" };
      throw error;
    }
  });

  return run.immediate();
}
