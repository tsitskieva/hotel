import { bookingHorizonEnd } from "@/lib/availability";
import { isEditableStatus, transitionBlocker, type TransitionBlocker } from "@/lib/bookingLifecycle";
import { quoteRequest, requestShortages, type RequestQuote, type Shortage, type StayError } from "@/lib/bookingQuote";
import { db } from "@/lib/db";
import {
  RequestChangedError,
  getRequestRows,
  insertRequestRows,
  replaceRequestRooms,
  resolveRequestId,
  transitionRequestStatus,
  type NewRequestFields,
  type PricedRoom,
} from "@/lib/db/bookings";
import type { AcceptedEditions } from "@/lib/documentAcceptance";
import { requestEditVersion, sameEditVersion, type RequestEditVersion } from "@/lib/requestEditVersion";
import { checkGuestConsent, type ConsentCheck } from "@/lib/siteDocuments";
import type { BookingRecord, BookingStatus, RequestInput, RequestRoom } from "@/types";

/**
 * Пути записи заявки (задача 11): создание, смена статуса, правка. Заявка — группа строк с
 * общим request_id, поэтому каждый путь читает все её строки, проверяет и пишет их одним куском:
 * `db.transaction(...).immediate()`, без await внутри. Продление удержания — тем же порядком в
 * lib/holdExtension.ts.
 *
 * Почему так (раздел 9.1 файла состояния, правило 6 CLAUDE.md):
 * - синхронный кусок без await — в одном процессе Node его не разрежет другой запрос;
 * - IMMEDIATE берёт блокировку записи сразу, до чтения: второй процесс или второе соединение
 *   ждёт, пока первый допишет, и проверяет занятость уже по записанному;
 * - изменённых строк ровно столько, сколько номеров, — иначе откат (RequestChangedError).
 * Вызывающий читает тело запроса ДО вызова: запись, прочитанная до `await request.json()`,
 * для проверки не годится.
 *
 * SQL уровня заявки — в lib/db/bookings.ts; здесь порядок шагов. Отдельным модулем потому, что
 * проверка (lib/bookingQuote.ts) сама импортирует lib/db/bookings.ts.
 */

export type QuoteFailure = Extract<RequestQuote, { ok: false }>;

/** Отказ без поля `ok` — подробности для тела ответа ручки (номер, категория, нехватки) */
export function failureDetails<T extends { ok: false }>(failure: T): Omit<T, "ok"> {
  const details: Partial<T> = { ...failure };
  delete details.ok;
  return details as Omit<T, "ok">;
}

// ── Создание ──────────────────────────────────────────────────────────────────

export type CreateRequestResult = { ok: true; booking: BookingRecord; totalPrice: number } | QuoteFailure;

type NewRequest = RequestInput & Omit<NewRequestFields, keyof RequestInput>;
type CreateOptions = { notBefore?: string; notAfter?: string; now?: Date };

/**
 * Проверить все номера и вставить все строки. Отказ по любому номеру — отказ всей заявке,
 * ничего не записано. Возвращает якорь: его id — номер заявки, его токен получает гость.
 */
export function createRequest(input: NewRequest, options: CreateOptions = {}): CreateRequestResult {
  return db.transaction((): CreateRequestResult => checkAndInsert(input, options)).immediate();
}

function checkAndInsert(input: NewRequest, { notBefore, notAfter, now = new Date() }: CreateOptions): CreateRequestResult {
  const quote = quoteRequest(input, { notBefore, notAfter, now });
  if (!quote.ok) return quote;

  const booking = insertRequestRows(
    input,
    input.rooms.map((room, index) => ({ ...room, totalPrice: quote.rooms[index].totalPrice })),
    now
  );
  return { ok: true, booking, totalPrice: quote.totalPrice };
}

export type ConsentFailure = Extract<ConsentCheck, { ok: false }>;

/**
 * Заявка с сайта: то же, что createRequest, плюс согласие гостя. Сверка редакций и запись — один кусок под BEGIN IMMEDIATE, как и публикация
 * документа (lib/db/siteDocuments.ts), поэтому порядок строгий и между процессами. Сверка раньше проверки номеров: при отказе заявка, цена
 * и удержание не затронуты, а гость подтверждает согласие, не теряя выбранного.
 */
export function createGuestRequest(input: NewRequest, accepted: AcceptedEditions | null, options: CreateOptions = {}): CreateRequestResult | ConsentFailure {
  return db
    .transaction((): CreateRequestResult | ConsentFailure => {
      const consent = checkGuestConsent(accepted);
      if (!consent.ok) return consent;
      return checkAndInsert({ ...input, documentAcceptance: consent.acceptance }, options);
    })
    .immediate();
}

// ── Смена статуса ─────────────────────────────────────────────────────────────

export type TransitionError = "not_found" | TransitionBlocker | "room_taken" | "status_changed";
export type TransitionResult =
  | { ok: true; booking: BookingRecord }
  /** `shortages` — только у room_taken: каких категорий не хватило, сколько нужно и сколько свободно */
  | { ok: false; error: TransitionError; shortages?: Shortage[] };

/**
 * Перевести заявку (по id любой её строки) в статус `to` — все номера разом.
 *
 * Подтверждать нечего, если номер уже занят. Заявка с истёкшим сроком удержания (раздел 9.1)
 * номер больше не держит, и за это время его могли занять; своя же заявка из проверки
 * исключена, поэтому для не истёкшей заявки условие не срабатывает никогда — отдельной ветки
 * «истёкшая/не истёкшая» здесь не нужно. Отказ — только по занятости: снятая категория и
 * прочие отказы подтверждению не мешают, как и раньше. Занятость проверяется сама по себе, а
 * не через полную проверку заявки: номер, в котором гостей больше, чем теперь вмещает
 * категория, иначе остановил бы проверку раньше занятости, и подтверждение прошло бы без неё
 * (найдено на этапе 1 задачи 11, исправлено на этапе 3).
 */
export function transitionRequest(
  id: number,
  to: BookingStatus,
  { today, now = new Date() }: { today: string; now?: Date }
): TransitionResult {
  const run = db.transaction((): TransitionResult => {
    const requestId = resolveRequestId(id);
    if (requestId === undefined) return { ok: false, error: "not_found" };
    const rows = getRequestRows(requestId);
    const anchor = rows[0];

    const blocker = transitionBlocker(anchor, to, today);
    if (blocker) return { ok: false, error: blocker };

    if (anchor.status === "pending" && to === "confirmed") {
      const shortages = requestShortages(
        { checkIn: anchor.checkIn, checkOut: anchor.checkOut, rooms: rows },
        { excludeRequestId: requestId, now }
      );
      if (shortages.length > 0) return { ok: false, error: "room_taken", shortages };
    }

    try {
      return { ok: true, booking: transitionRequestStatus(requestId, rows.length, anchor.status, to, now) };
    } catch (error) {
      // Кто-то успел изменить заявку, или её строки разошлись мимо слоя записи
      if (error instanceof RequestChangedError) return { ok: false, error: "status_changed" };
      throw error;
    }
  });
  return run.immediate();
}

// ── Правка ────────────────────────────────────────────────────────────────────

/** Номер в правке: `rowId` — строка, из которой он пришёл (у нового номера — нет) */
export type EditedRoom = RequestRoom & { rowId?: number };

export interface RequestEdit {
  checkIn: string;
  checkOut: string;
  guestName: string;
  contact: string;
  contactEmail?: string | null;
  rooms: EditedRoom[];
}

export type UpdateError =
  | "not_found"
  | "not_editable"
  | "multiroom_edit_unavailable"
  | "check_in_locked"
  | "rooms_locked"
  | "edit_conflict"
  | "unknown_row"
  | StayError;
export type UpdateResult =
  | { ok: true; booking: BookingRecord }
  | ({ ok: false; error: UpdateError } & Partial<Omit<QuoteFailure, "ok" | "error">>);

function sameServices(a: string[], b: string[]): boolean {
  const key = (ids: string[]) => [...ids].sort().join(",");
  return key(a) === key(b);
}

/**
 * Правка заявки: даты, контакты и состав номеров.
 *
 * Номер правки привязан к строке своим `rowId`: по нему решается, какой номер «тот же» (сумма,
 * «в продаже», «после заезда», «дети не записаны»); номер без `rowId` — новый, чужой или
 * несуществующий `rowId` — отказ `unknown_row`. Записываются номера по порядку
 * (replaceRequestRooms): номер i ложится в i-ю строку заявки, лишние строки удаляются с конца,
 * новые добавляются в конец; якорь и его токен остаются.
 *
 * `expectedVersion` — отпечаток заявки, из которой открыта форма (lib/requestEditVersion.ts).
 * Сверяется первым после чтения строк, в той же транзакции: данные, которые форма способна
 * перезаписать, с тех пор изменило другое сохранение — `edit_conflict`, ничего не записано.
 * Иначе форма из второго окна молча вернула бы убранный номер, убрала добавленный или откатила
 * категорию, гостей, услуги, даты и контакты к тому, что видела при открытии.
 *
 * Сумма (правило 5 CLAUDE.md, применённое к номеру): у номера сменились категория, гости или
 * услуги — по текущим ценам; сменились даты — у всех номеров; иначе сумма номера прежняя —
 * имя или контакт не должны менять её сами. Если ничего из этого не менялось, проверки
 * занятости нет, как и раньше; иначе проверяется весь новый состав, без своей заявки.
 * Добавленный номер, новая категория и добавленная услуга должны быть в продаже; прежние могли
 * снять с продажи после приёма заявки, и правке они не мешают.
 *
 * `singleRoomOnly` — прежнее тело правки (один номер, без `rowId` и отпечатка, из вкладки,
 * открытой до выкладки задачи 11): у заявки из нескольких строк такая правка молча убрала бы
 * номера, поэтому отказ; у заявки из одной строки — «кто сохранил последним», как до задачи 11.
 */
export function updateRequest(
  id: number,
  edit: RequestEdit,
  options: { today: string; now?: Date } & (
    | { singleRoomOnly: true; expectedVersion?: undefined }
    | { singleRoomOnly?: false; expectedVersion: RequestEditVersion }
  )
): UpdateResult {
  const { today, now = new Date(), singleRoomOnly = false, expectedVersion } = options;
  const run = db.transaction((): UpdateResult => {
    const requestId = resolveRequestId(id);
    if (requestId === undefined) return { ok: false, error: "not_found" };
    const rows = getRequestRows(requestId);
    const anchor = rows[0];

    if (!isEditableStatus(anchor.status)) return { ok: false, error: "not_editable" };
    if (singleRoomOnly && rows.length > 1) return { ok: false, error: "multiroom_edit_unavailable" };
    if (expectedVersion && !sameEditVersion(expectedVersion, requestEditVersion(anchor, rows))) {
      return { ok: false, error: "edit_conflict" };
    }
    // Существующий номер — только строка этой заявки. Устаревшую форму уже отсёк отпечаток,
    // так что сюда чужой rowId попадает только из испорченного запроса: новым номером его не делаем
    const own = new Set(rows.map((row) => row.id));
    if (edit.rooms.some((room) => room.rowId !== undefined && !own.has(room.rowId))) {
      return { ok: false, error: "unknown_row" };
    }
    if (anchor.status === "checked_in" && edit.checkIn !== anchor.checkIn) {
      return { ok: false, error: "check_in_locked" };
    }
    // После заезда номера не добавляются, не убираются и не заменяются другими: это ранний
    // выезд части гостей, а статус у заявки один — отметить его нечем (решение по задаче 11).
    // Менять можно категорию, гостей и услуги у тех же номеров — поэтому сравниваются строки,
    // а не только их число
    if (anchor.status === "checked_in") {
      const edited = new Set(edit.rooms.map((room) => room.rowId));
      if (edit.rooms.length !== rows.length || rows.some((row) => !edited.has(row.id))) {
        return { ok: false, error: "rooms_locked" };
      }
    }

    const datesChanged = edit.checkIn !== anchor.checkIn || edit.checkOut !== anchor.checkOut;
    const byId = new Map(rows.map((row) => [row.id, row]));
    // Прежнее тело правки знает только общее число гостей: если оно не менялось, записанное
    // число детей остаётся, иначе становится «не записано»
    const rooms = edit.rooms.map((room) => {
      const source = room.rowId === undefined ? undefined : byId.get(room.rowId);
      return room.children === null && source && source.guests === room.guests
        ? { ...room, children: source.children }
        : room;
    });
    const kept = rooms.map((room) => {
      const source = room.rowId === undefined ? undefined : byId.get(room.rowId);
      const unchanged =
        !datesChanged &&
        source !== undefined &&
        source.roomId === room.roomId &&
        source.guests === room.guests &&
        sameServices(source.upsellIds, room.upsellIds);
      return unchanged ? source : undefined;
    });
    const compositionChanged =
      rooms.length !== rows.length || kept.some((source) => source === undefined);

    let priced: PricedRoom[];
    if (compositionChanged) {
      const existing = rooms.map((room) => (room.rowId === undefined ? undefined : byId.get(room.rowId)));
      const quote = quoteRequest(
        {
          ...edit,
          rooms: rooms.map((room, index) => ({
            ...room,
            existing: existing[index] && { roomId: existing[index].roomId, upsellIds: existing[index].upsellIds },
            keptServiceIds: index === 0 ? anchor.upsellIds : undefined,
          })),
        },
        {
          excludeRequestId: requestId,
          notBefore: edit.checkIn !== anchor.checkIn ? today : undefined,
          // Горизонт — только у изменённого выезда, как прошлое у изменённого заезда: заявку,
          // принятую до правила, можно править, не трогая её даты
          notAfter: edit.checkOut !== anchor.checkOut ? bookingHorizonEnd(today) : undefined,
          now,
        }
      );
      if (!quote.ok) return { ok: false, ...failureDetails(quote) };
      priced = rooms.map((room, index) => ({
        ...room,
        totalPrice: kept[index]?.totalPrice ?? quote.rooms[index].totalPrice,
      }));
    } else {
      priced = rooms.map((room, index) => ({ ...room, totalPrice: kept[index]!.totalPrice }));
    }

    return { ok: true, booking: replaceRequestRooms(requestId, edit, priced, now) };
  });
  return run.immediate();
}
