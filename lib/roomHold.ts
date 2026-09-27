import { siteConfig } from "@/config/site.config";
import {
  HOTEL_TIME_ZONE,
  fromSqliteTimestamp,
  hotelDateOf,
  hotelDayStart,
  hotelInstant,
  shiftDays,
  toSqliteTimestamp,
} from "@/lib/dates";
import { placeholders } from "@/lib/db/sql";
import type { BookingStatus } from "@/types";

/**
 * Понятие «заявка или бронь занимает номер» — и только оно.
 *
 * Занятость решает три вещи: свободные даты в календаре на сайте, отказ сервера при заявке
 * на занятые даты и счётчик свободных номеров на дашборде. Ни фильтр «В работе», ни состав
 * шахматки сюда не относятся, хотя перечисляют похожие статусы: это совпадение состава,
 * а не одно правило. Поэтому здесь сознательно нет реэкспорта для других понятий —
 * им положено меняться независимо.
 *
 * Подтверждённая бронь и заселённый гость держат номер, пока не закроются. Новая заявка —
 * только до срока удержания (раздел 9.1 файла состояния): иначе брошенные заявки копятся,
 * и номера выглядят занятыми, будучи свободными. Отпустив номер, просроченная заявка
 * обязана остаться в фильтре «В работе» и в шахматке — администратор должен её разобрать.
 */

// ── Расписание обработки заявок ───────────────────────────────────────────────

export interface ProcessingSchedule {
  /** Границы окна в минутах от начала суток отеля; конец 24*60 — конец суток */
  startMinutes: number;
  endMinutes: number;
  /** Срок ответа: и обещание гостю, и порог переноса на следующее окно */
  responseMs: number;
}

const MINUTES_PER_DAY = 24 * 60;

function parseClock(value: string, field: string): number {
  const match = /^(\d{1,2}):(\d{2})$/.exec(value.trim());
  const minutes = match ? Number(match[1]) * 60 + Number(match[2]) : NaN;
  if (!Number.isFinite(minutes) || minutes < 0 || minutes > MINUTES_PER_DAY) {
    throw new Error(
      `Неверное время в config/site.config.ts → booking.requests.processingWindow.${field}: "${value}". ` +
        `Нужен формат «ЧЧ:ММ» от «00:00» до «24:00».`
    );
  }
  return minutes;
}

/**
 * Разбор и проверка расписания. Падает при загрузке модуля с внятным текстом, а не отдаёт
 * молча бессмысленные сроки: ошибку в расписании отеля замечают при адаптации шаблона,
 * а не через неделю по странным срокам в заявках.
 */
export function parseSchedule(requests: {
  processingWindow: { start: string; end: string };
  responseHours: number;
}): ProcessingSchedule {
  const startMinutes = parseClock(requests.processingWindow.start, "start");
  const endMinutes = parseClock(requests.processingWindow.end, "end");
  const responseHours = requests.responseHours;

  if (endMinutes <= startMinutes) {
    throw new Error(
      `Окно обработки заявок кончается не позже, чем начинается: ` +
        `${requests.processingWindow.start}–${requests.processingWindow.end}. ` +
        `Окно внутри одних суток; круглосуточный разбор — это «00:00»–«24:00».`
    );
  }
  if (!Number.isFinite(responseHours) || responseHours <= 0) {
    throw new Error(
      `Неверный срок ответа в config/site.config.ts → booking.requests.responseHours: ${responseHours}.`
    );
  }
  if (responseHours * 60 > endMinutes - startMinutes) {
    throw new Error(
      `Срок ответа (${responseHours} ч.) больше окна обработки заявок ` +
        `(${requests.processingWindow.start}–${requests.processingWindow.end}). ` +
        `При таком расписании ни одна заявка не успевает попасть в текущее окно.`
    );
  }

  return { startMinutes, endMinutes, responseMs: responseHours * 3_600_000 };
}

/** Расписание этого отеля. Меняется в конфиге при адаптации, в коде — нигде. */
export const HOTEL_SCHEDULE = parseSchedule(siteConfig.booking.requests);

export const RESPONSE_HOURS = siteConfig.booking.requests.responseHours;

interface ProcessingWindow {
  start: Date;
  end: Date;
}

/**
 * Граница окна как абсолютный момент. Полночь идёт через `hotelDayStart`: в поясе,
 * переводящем часы ровно в полночь, её может не существовать, и наивный расчёт уехал бы
 * в предыдущие сутки (подробности — в lib/dates.ts).
 */
function windowEdge(isoDate: string, minutes: number): Date {
  if (minutes === 0) return hotelDayStart(isoDate);
  if (minutes === MINUTES_PER_DAY) return hotelDayStart(shiftDays(isoDate, 1));
  return hotelInstant(isoDate, Math.floor(minutes / 60), minutes % 60);
}

function windowOn(isoDate: string, schedule: ProcessingSchedule): ProcessingWindow {
  return {
    start: windowEdge(isoDate, schedule.startMinutes),
    end: windowEdge(isoDate, schedule.endMinutes),
  };
}

/** Окно, внутри которого лежит момент, или null — администратор в это время не работает */
function windowContaining(instant: Date, schedule: ProcessingSchedule): ProcessingWindow | null {
  const date = hotelDateOf(instant);
  // Соседние сутки нужны из-за границ: момент ровно в полночь принадлежит окну, которое
  // началось в эту полночь, а не закончившемуся окну прошлых суток.
  for (const offset of [-1, 0, 1]) {
    const window = windowOn(shiftDays(date, offset), schedule);
    if (window.start <= instant && instant < window.end) return window;
  }
  return null;
}

/**
 * Весь ли отрезок [from, to) — рабочее время администратора.
 *
 * Именно это, а не «заявка пришла внутрь окна», решает, какой текст увидит гость. Окна
 * могут идти встык (круглосуточный разбор — это окно 00:00–24:00, и конец одних суток
 * совпадает с началом следующих): перерыва в работе тогда нет, и обещание «ответим в
 * течение срока ответа» остаётся правдой через границу суток. Поэтому отрезок проходится
 * окно за окном, а не проверяется на попадание в одно.
 */
function isWorkingThrough(from: Date, to: Date, schedule: ProcessingSchedule): boolean {
  let cursor = from;
  // Срок ответа не превышает длину окна (проверено в parseSchedule), так что отрезок
  // укладывается в два-три окна. Счётчик — страховка от бесконечного цикла, не логика.
  for (let guard = 0; guard < 8 && cursor < to; guard++) {
    const window = windowContaining(cursor, schedule);
    if (!window) return false;
    cursor = window.end;
  }
  return cursor >= to;
}

export interface RequestHold {
  /** Абсолютный момент, до которого заявка держит номер */
  until: Date;
  /** Начало окна, в котором администратор возьмётся за заявку */
  replyWindowStart: Date;
  /**
   * Ответ обещан в течение срока ответа. Считается отдельно от `until` намеренно: срок
   * удержания и текст для гостя — разные вещи. При круглосуточном разборе заявка,
   * поданная в 23:00, держит номер до конца следующих суток, но администратор при этом
   * работает без перерыва, и обещать гостю ответ «завтра после 00:00» было бы неправдой.
   */
  withinResponseTime: boolean;
}

/**
 * Правило удержания номера по заявке — раздел 9.1 файла состояния проекта:
 *
 * 1. Если заявка пришла в окно обработки и до конца окна остаётся не меньше срока ответа —
 *    номер держится до конца этого окна.
 * 2. Иначе — до конца следующего окна.
 *
 * Результат — абсолютный момент, а не длительность: его показывают и гостю, и
 * администратору, а отсчёт «12 рабочих часов» показать нельзя.
 *
 * Ночь до открытия окна — отдельная ветка и единственное место, где ошибается наивная
 * реализация: в 03:00 окно сегодняшних суток ещё не открывалось, и «следующее окно» —
 * это сегодняшнее, а не завтрашнее.
 */
export function computeRequestHold(
  now: Date,
  schedule: ProcessingSchedule = HOTEL_SCHEDULE
): RequestHold {
  const date = hotelDateOf(now);
  const today = windowOn(date, schedule);
  const withinResponseTime = isWorkingThrough(
    now,
    new Date(now.getTime() + schedule.responseMs),
    schedule
  );

  // Окно сегодняшних суток ещё не открывалось — держим до его конца
  if (now < today.start) {
    return { until: today.end, replyWindowStart: today.start, withinResponseTime };
  }
  // Внутри окна, и до конца остаётся не меньше срока ответа
  if (now < today.end && today.end.getTime() - now.getTime() >= schedule.responseMs) {
    return { until: today.end, replyWindowStart: today.start, withinResponseTime };
  }

  const next = windowOn(shiftDays(date, 1), schedule);
  return { until: next.end, replyWindowStart: next.start, withinResponseTime };
}

// ── Занимает ли запись номер ──────────────────────────────────────────────────

/** Держат номер, пока не закроются */
const PERMANENT_HOLD_STATUSES: readonly BookingStatus[] = ["confirmed", "checked_in"];
/** Держат номер до срока удержания */
const TIMED_HOLD_STATUSES: readonly BookingStatus[] = ["pending"];

/**
 * Срок удержания для новой записи. Единственное место, где он назначается: заявка получает
 * срок по правилу, у остальных статусов удержание бессрочно и колонка пуста.
 *
 * `now` — момент приёма заявки. Сид передаёт его явно, чтобы демо-данные были
 * воспроизводимы и содержали заявки в обоих состояниях.
 */
export function holdUntilForNewRecord(status: BookingStatus, now: Date = new Date()): string | null {
  if (!TIMED_HOLD_STATUSES.includes(status)) return null;
  return toSqliteTimestamp(computeRequestHold(now).until);
}

/**
 * Занимает ли эта запись номер. Принимает запись, а не статус: занятость зависит ещё и от
 * срока удержания, и каждому вызывающему незачем знать, из каких полей она складывается.
 */
export function holdsRoom(
  booking: { status: BookingStatus; holdUntil: string | null },
  now: Date = new Date()
): boolean {
  if (PERMANENT_HOLD_STATUSES.includes(booking.status)) return true;
  if (!TIMED_HOLD_STATUSES.includes(booking.status)) return false;
  // Пустой срок — «не держит». Обратное толкование вернуло бы бессрочное удержание,
  // причём невидимо; а так заявка сразу видна администратору как просроченная.
  return booking.holdUntil !== null && booking.holdUntil > toSqliteTimestamp(now);
}

/**
 * То же правило для SQL — фрагмент условия и его параметры по порядку. Единственный способ
 * спросить про занятость в запросе: вручную собранный `status IN (...)` разъезжается с
 * правилом молча. Сравнение сроков строковое: и колонка, и параметр — UTC «ГГГГ-ММ-ДД ЧЧ:ММ:СС».
 */
export function roomHoldCondition(now: Date = new Date()): { sql: string; params: unknown[] } {
  return {
    sql:
      `(status IN (${placeholders(PERMANENT_HOLD_STATUSES)})` +
      ` OR (status IN (${placeholders(TIMED_HOLD_STATUSES)}) AND hold_until > ?))`,
    params: [...PERMANENT_HOLD_STATUSES, ...TIMED_HOLD_STATUSES, toSqliteTimestamp(now)],
  };
}

/** Заявка, у которой срок вышел: номер уже отпущен, но разобрать её всё равно нужно */
export function requestHoldExpired(
  booking: { status: BookingStatus; holdUntil: string | null },
  now: Date = new Date()
): boolean {
  return TIMED_HOLD_STATUSES.includes(booking.status) && !holdsRoom(booking, now);
}

// ── Продление удержания администратором ───────────────────────────────────────
//
// Правило 9.1 не меняется: администратор может только сдвинуть срок вперёд, не дальше
// конца дня заезда. Сократить срок нельзя — это частичная отмена удержания, её не делаем.
// Свободен ли номер, решает не здесь, а lib/holdExtension.ts — той же проверкой, что
// подтверждение.

export type HoldExtensionBlocker = "hold_in_past" | "hold_not_later" | "hold_after_check_in";

/** Предел продления — конец дня заезда (24:00 по времени отеля) */
export function holdExtensionLimit(checkIn: string): Date {
  return hotelDayStart(shiftDays(checkIn, 1));
}

/** Не раньше чего должен быть новый срок: позже «сейчас» и позже текущего срока */
function extensionFloor(holdUntil: string | null, now: Date): Date {
  const current = holdUntil ? fromSqliteTimestamp(holdUntil) : null;
  return current && current > now ? current : now;
}

/**
 * Можно ли продлить до `until` (null — можно). Все моменты абсолютные; секунды не важны:
 * срок выбирается с точностью до минуты, и сравнение идёт в той же строковой форме, что в базе.
 */
export function holdExtensionBlocker(
  booking: { holdUntil: string | null; checkIn: string },
  until: Date,
  now: Date = new Date()
): HoldExtensionBlocker | null {
  const target = toSqliteTimestamp(until);
  if (target <= toSqliteTimestamp(now)) return "hold_in_past";
  if (booking.holdUntil && target <= booking.holdUntil) return "hold_not_later";
  if (target > toSqliteTimestamp(holdExtensionLimit(booking.checkIn))) return "hold_after_check_in";
  return null;
}

/**
 * Какой срок предложить в форме: тот, что правило 9.1 дало бы заявке, пришедшей в момент
 * «позже из сейчас и текущего срока». От 10:00 — до конца сегодняшнего окна; от текущего
 * срока 21:00 (конец окна) — до 21:00 следующих суток. null — продлевать некуда: предел не
 * позже текущего срока или «сейчас».
 *
 * Упёрлись в предел — предлагается последняя минута дня заезда (23:59), а не сам предел:
 * администратор выбирает срок полями «дата» и «время», и 24:00 этого дня в них не записать
 * (время — до 23:59, а следующая дата уже за пределом).
 */
export function suggestedHoldExtension(
  booking: { holdUntil: string | null; checkIn: string },
  now: Date = new Date(),
  schedule: ProcessingSchedule = HOTEL_SCHEDULE
): Date | null {
  const floor = extensionFloor(booking.holdUntil, now);
  const lastMinute = new Date(holdExtensionLimit(booking.checkIn).getTime() - 60_000);
  const byRule = computeRequestHold(floor, schedule).until;
  const suggestion = byRule < lastMinute ? byRule : lastMinute;
  return holdExtensionBlocker(booking, suggestion, now) === null ? suggestion : null;
}

// ── Подписи для гостя ─────────────────────────────────────────────────────────

/** «21:00» по времени отеля */
export function formatHoldTime(instant: Date): string {
  return instant.toLocaleTimeString("ru-RU", {
    timeZone: HOTEL_TIME_ZONE,
    hour: "2-digit",
    minute: "2-digit",
  });
}

/** «22 сентября» по времени отеля — абсолютно, без «сегодня» и «завтра» */
export function formatHoldDate(instant: Date): string {
  return instant.toLocaleDateString("ru-RU", {
    timeZone: HOTEL_TIME_ZONE,
    day: "numeric",
    month: "long",
  });
}

/**
 * Момент удержания одной строкой: «21:00», а если он приходится уже на другие сутки отеля —
 * «00:00, 23 сентября». Дата добавляется только когда без неё время читалось бы как
 * сегодняшнее: при круглосуточном разборе срок легко уезжает за полночь.
 */
export function formatHoldMoment(instant: Date, reference: Date): string {
  const time = formatHoldTime(instant);
  return hotelDateOf(instant) === hotelDateOf(reference)
    ? time
    : `${time}, ${formatHoldDate(instant)}`;
}
