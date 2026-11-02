import { formatDateRange, guestsWord, nightsLabel, nightsWord } from "@/components/booking/formatting";
import type { Catalog } from "@/components/catalog/CatalogProvider";
import { HOTEL_TIME_ZONE, hotelToday } from "@/lib/dates";
import { recordNoun, transitionLabel } from "@/lib/bookingLifecycle";
import { holdsRoom, requestHoldExpired } from "@/lib/roomHold";
import { nightsBetween, type PricingLine } from "@/lib/pricing";
import { BOOKING_HORIZON_YEARS, MAX_STAY_NIGHTS } from "@/lib/availability";
import type { BookingRecord, BookingStatus, GuestEmailKind, GuestEmailOutcome } from "@/types";

/** Подписи и ссылки для броней в админке. Цены и даты — из components/booking/formatting.ts. */

export const SOURCE_LABELS: Record<BookingRecord["source"], string> = {
  guest: "С сайта",
  admin: "Создана администратором",
};

/**
 * Ссылка, по которой администратор сразу звонит гостю. Телефон хранится в едином виде
 * («+7 900 000 00 01»), но записи, сделанные до этого правила, могли остаться с другим
 * написанием — поэтому не разбор, а отбрасывание всего, кроме цифр и «+».
 */
export function contactHref(contact: string): string | null {
  const digits = contact.replace(/[^\d+]/g, "");
  return digits.length >= 5 ? `tel:${digits}` : null;
}

export function roomName(catalog: Catalog, roomId: string): string {
  return catalog.rooms.find((r) => r.id === roomId)?.name ?? roomId;
}

/** Названия услуг; услуга, которой больше нет в конфиге, помечается, а не пропадает молча */
export function serviceNames(catalog: Catalog, upsellIds: string[]): string[] {
  return upsellIds.map((id) => {
    const service = catalog.services.find((s) => s.id === id);
    if (!service) return `${id} (услуга удалена)`;
    return service.isActive ? service.name : `${service.name} (снята с предложения)`;
  });
}

/** Подпись строки разбивки стоимости — как в итоге формы бронирования на сайте */
export function pricingLineLabel(
  catalog: Catalog,
  line: PricingLine,
  booking: Pick<BookingRecord, "roomId" | "guests">,
  nights: number
): string {
  if (line.kind === "room") return `${roomName(catalog, booking.roomId)} × ${nights} ${nightsWord(nights)}`;

  const service = catalog.services.find((s) => s.id === line.serviceId);
  if (!service) return "Услуга";
  const g = `${booking.guests} ${guestsWord(booking.guests)}`;
  const n = `${nights} ${nightsWord(nights)}`;
  switch (service.unit) {
    case "per_night":
      return `${service.name} × ${n}`;
    case "per_person":
      return `${service.name} × ${g}`;
    case "per_person_per_night":
      return `${service.name} × ${g} × ${n}`;
    default:
      return service.name;
  }
}

/** «15–19 сентября · 4 ночи»; год — только если заезд не в текущем году отеля */
export function stayLabel(checkIn: string, checkOut: string): string {
  const nights = nightsBetween(checkIn, checkOut);
  const year = checkIn.slice(0, 4);
  const yearSuffix = year !== hotelToday().slice(0, 4) ? ` ${year}` : "";
  return `${formatDateRange(checkIn, checkOut)}${yearSuffix} · ${nights} ${nightsWord(nights)}`;
}

/**
 * Момент из БД (UTC «ГГГГ-ММ-ДД ЧЧ:ММ:СС») во время отеля: «15.09.2026, 13:40».
 *
 * Пояс задан явно, а не взят у окружения. Иначе одна и та же запись выглядит по-разному
 * на сервере и в браузере администратора: при рендере на сервере — в поясе VPS, после
 * гидратации — в поясе его ноутбука. Администратор отеля должен видеть время своей стойки.
 */
function timestampToDate(value: string): Date {
  return new Date(`${value.replace(" ", "T")}Z`);
}

export function formatTimestamp(value: string): string {
  return timestampToDate(value).toLocaleString("ru-RU", {
    timeZone: HOTEL_TIME_ZONE,
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

/** Только дата из момента БД, по времени отеля: «15.09.2026» */
export function formatTimestampDate(value: string): string {
  return timestampToDate(value).toLocaleDateString("ru-RU", { timeZone: HOTEL_TIME_ZONE });
}

/**
 * Срок удержания номера по заявке (раздел 9.1) — короткая подпись для списка и полная для
 * карточки. null означает «у записи нет срока»: подтверждённая бронь и заселённый гость
 * держат номер, пока не закроются, и срок им показывать незачем.
 *
 * `now` приходит с сервера, а не берётся из часов браузера: иначе разметка после гидратации
 * разошлась бы с серверной, а администратор в другом поясе видел бы другое состояние.
 */
export function holdLabel(
  booking: Pick<BookingRecord, "status" | "holdUntil">,
  now: Date
): { expired: boolean; moment: string | null; short: string; full: string } | null {
  if (booking.status !== "pending") return null;
  const expired = requestHoldExpired(booking, now);

  if (!booking.holdUntil) {
    // Срока нет вовсе: заявка принята до появления правила и миграцией не заполнена.
    // Номер она не держит, и молчать об этом нельзя.
    return {
      expired: true,
      moment: null,
      short: "срок не задан",
      full: "Срок удержания не задан — номер не держится",
    };
  }

  const moment = formatTimestamp(booking.holdUntil);
  return expired
    ? { expired, moment, short: `срок вышел ${moment}`, full: `Срок вышел ${moment} — номер свободен` }
    : { expired, moment, short: `держит номер до ${moment}`, full: `Держит номер до ${moment}` };
}

/** Коды ошибок API броней → текст для администратора */
const API_ERROR_MESSAGES: Record<string, string> = {
  unavailable: "На эти даты нет свободных номеров выбранного типа.",
  too_many_guests: "Столько гостей не поместится в выбранный номер.",
  invalid_dates: `Проверьте даты: выезд должен быть позже заезда, срок — не больше ${nightsLabel(MAX_STAY_NIGHTS)}.`,
  past_date: "Дата заезда уже прошла.",
  beyond_horizon: `Бронирование — не дальше чем на ${BOOKING_HORIZON_YEARS} года вперёд: выезд не позже той же даты через ${BOOKING_HORIZON_YEARS} года.`,
  unknown_room: "Такого типа номера нет.",
  unknown_service: "Одной из услуг больше нет.",
  room_inactive: "Этот тип номера снят с продажи — верните его в разделе «Номера».",
  service_inactive: "Эта услуга снята с предложения — верните её в разделе «Услуги».",
  check_in_not_today: "Сразу заселить можно только с заездом сегодня.",
  check_in_locked: "Гость уже заехал — дату заезда изменить нельзя.",
  not_editable: "Завершённую или отменённую бронь изменить нельзя.",
  not_allowed: "Это действие недоступно для текущего статуса брони.",
  before_check_in: "Это можно отметить только начиная с даты заезда.",
  status_changed: "Статус брони только что изменился. Обновите страницу.",
  room_taken: "Свободных номеров этого типа на эти даты больше нет.",
  // Продление удержания (задача 6)
  hold_in_past: "Этот момент уже прошёл — выберите срок позже текущего времени.",
  hold_not_later: "Новый срок должен быть позже текущего: сократить удержание нельзя.",
  hold_after_check_in: "Удержание можно продлить не дальше конца дня заезда.",
  hold_changed: "Срок удержания только что изменили в другой вкладке. Обновите страницу.",
  invalid_input: "Проверьте заполнение полей.",
  not_found: "Бронь не найдена.",
  // Задача 11
  rooms_locked: "Гость уже заехал — номера в заявке не добавляются, не убираются и не заменяются.",
  multiroom_edit_unavailable: "Заявка теперь на несколько номеров. Обновите страницу и измените её заново.",
  edit_conflict: "Заявку изменили в другом окне. Обновите данные и повторите правку.",
  unknown_row: "Номера в форме не совпадают с заявкой. Обновите страницу и повторите правку.",
};

/**
 * Письма гостю (раздел 9) — как они называются в карточке. Вид письма и исход отдельно:
 * администратор должен видеть, какое именно письмо не дошло, а не только что «что-то не ушло».
 */
export const GUEST_EMAIL_KIND_LABELS: Record<GuestEmailKind, string> = {
  received: "Заявка принята",
  confirmed: "Бронирование подтверждено",
  closed: "Заявка закрыта",
};

/**
 * Подпись письма в истории. Отказ отеля пишется видом `closed` (lib/notifications/guestEmail.ts),
 * но у отклонённой заявки администратору понятнее, что ушёл именно отказ.
 */
export function guestEmailKindLabel(kind: GuestEmailKind, status: BookingStatus): string {
  return kind === "closed" && status === "declined" ? "Отказ по заявке" : GUEST_EMAIL_KIND_LABELS[kind];
}

/**
 * Строка истории о закрытии записи (момент — closedAt). Отмена заявки — это отказ самого
 * гостя, отмена брони — отмена; неявка отмечается отдельно.
 */
export function closedHistoryLabel(booking: Pick<BookingRecord, "status" | "closedFrom">): string {
  switch (booking.status) {
    case "declined":
      return "Отклонена";
    case "no_show":
      return "Отмечена неявка";
    default:
      return recordNoun(booking) === "Заявка" ? "Гость отказался" : "Отменена";
  }
}

/**
 * Вопрос перед необратимым действием: что будет и можно ли вернуть.
 *
 * «Номер освободится» — только если запись сейчас правда держит номер: заявка с истёкшим
 * сроком удержания его уже отпустила. Письмо упоминается, если у гостя есть почта, а действие
 * закрывает заявку или бронь (о неявке писем нет); «будет отправлено», а не «уйдёт» — без
 * настроенной почты или на демо-адрес письмо не уходит, это видно потом в истории писем.
 *
 * `roomsCount` — сколько номеров в заявке (задача 11, этап 2): больше одного — «Номера
 * освободятся». У заявки из одного номера (по умолчанию) текст не меняется.
 */
export function destructiveQuestion(
  booking: Pick<BookingRecord, "id" | "status" | "closedFrom" | "contactEmail" | "holdUntil">,
  to: Exclude<BookingStatus, "pending">,
  now: Date,
  roomsCount = 1
): string {
  const question =
    to === "no_show"
      ? "Отметить, что гость не явился?"
      : booking.status === "pending" && to === "cancelled"
        ? `Отметить, что гость отказался от заявки №${booking.id}?`
        : `${transitionLabel(booking.status, to)} №${booking.id}?`;
  const roomReleased = roomsCount > 1 ? "Номера освободятся" : "Номер освободится";
  const consequence = holdsRoom(booking, now)
    ? `${roomReleased}, вернуть ${recordNoun(booking, "acc")} будет нельзя.`
    : `Вернуть ${recordNoun(booking, "acc")} будет нельзя.`;
  const mail = booking.contactEmail && to !== "no_show" ? " Гостю будет отправлено письмо." : "";
  return `${question} ${consequence}${mail}`;
}

export const GUEST_EMAIL_OUTCOME_LABELS: Record<GuestEmailOutcome, string> = {
  sent: "отправлено",
  failed: "не удалось",
  unconfigured: "почта не настроена",
  // Зарезервированный для документации домен (example.com/.org/.net) — письмо намеренно
  // не уходило в сеть, а не потерялось: см. demoStubs.enabled в lib/notifications/email.ts.
  demo: "демо-адрес",
};

export function apiErrorMessage(code: unknown): string {
  return (typeof code === "string" && API_ERROR_MESSAGES[code]) || "Не удалось сохранить. Попробуйте ещё раз.";
}

// ── Отказы по номерам и занятости (задача 11, этап 3) ─────────────────────────

/** Нехватка номеров категории — как её отдаёт сервер (lib/bookingQuote.ts, Shortage) */
export interface ShortageInfo {
  roomId: string;
  need: number;
  free: number;
}

/** Подробности отказа из ответа ручки. Ответу доверяем не больше, чем любому вводу. */
export interface RefusalDetails {
  error: unknown;
  roomIndex?: number;
  roomId?: string;
  /** Какая услуга не прошла — у отказа по услуге */
  serviceId?: string;
  shortages: ShortageInfo[];
}

export function refusalDetails(data: unknown): RefusalDetails {
  const raw = (data ?? {}) as Record<string, unknown>;
  const shortages = Array.isArray(raw.shortages)
    ? raw.shortages.filter(
        (item): item is ShortageInfo =>
          typeof item === "object" &&
          item !== null &&
          typeof (item as ShortageInfo).roomId === "string" &&
          Number.isInteger((item as ShortageInfo).need) &&
          Number.isInteger((item as ShortageInfo).free)
      )
    : [];
  return {
    error: raw.error,
    roomIndex: Number.isInteger(raw.roomIndex) ? (raw.roomIndex as number) : undefined,
    roomId: typeof raw.roomId === "string" ? raw.roomId : undefined,
    serviceId: typeof raw.serviceId === "string" ? raw.serviceId : undefined,
    shortages,
  };
}

/** «свободных нет» / «свободен 1» / «свободно 2» */
export function freeLabel(free: number): string {
  if (free <= 0) return "свободных нет";
  const lastTwo = free % 100;
  return free % 10 === 1 && lastTwo !== 11 ? `свободен ${free}` : `свободно ${free}`;
}

/** Подпись категории в выборе: «свободно 0 из 2», «свободен 1 из 3», «свободно 4 из 5» */
export function freeOfLabel(free: number, units: number): string {
  return `${free <= 0 ? "свободно 0" : freeLabel(free)} из ${units}`;
}

/** «Люкс» — нужно 2, свободен 1; «Стандарт» — нужно 3, свободно 2 */
export function shortagesLabel(catalog: Catalog, shortages: ShortageInfo[]): string {
  return shortages
    .map((s) => `«${roomName(catalog, s.roomId)}» — нужно ${s.need}, ${freeLabel(s.free)}`)
    .join("; ");
}

/**
 * Отказ подтверждения или продления по занятости — словами, с тем, что делать дальше.
 *
 * Заявка из одного номера — прежний текст (категория — из ответа сервера). Из нескольких —
 * все категории, которых не хватило, сколько нужно и сколько свободно, и три выхода: изменить
 * состав, предложить другие даты, отклонить. Срок удержания не истёк, а номеров не хватает —
 * своя заявка из проверки исключена, значит, это уже случившееся перебронирование.
 */
export function occupancyRefusal({
  action,
  catalog,
  shortages,
  roomsCount,
  fallbackRoomId,
  stayDates,
  expired,
}: {
  action: "confirm" | "extend";
  catalog: Catalog;
  shortages: ShortageInfo[];
  roomsCount: number;
  /** Категория единственного номера — если сервер не прислал нехватку (старый ответ) */
  fallbackRoomId: string;
  stayDates: string;
  /** null — срок не истёк; иначе «истёк 12.11.2026, 21:00» или «не был задан» */
  expired: string | null;
}): string {
  const verb = action === "confirm" ? "Подтвердить заявку нельзя" : "Продлить удержание нельзя";
  const checkFirst = action === "confirm" ? "прежде чем подтверждать" : "прежде чем продлевать";

  if (roomsCount <= 1) {
    const roomLabel = roomName(catalog, shortages[0]?.roomId ?? fallbackRoomId);
    if (expired !== null) {
      const lead =
        action === "confirm"
          ? `Срок удержания ${expired}, и за это время свободных номеров категории «${roomLabel}» `
          : `За время, пока заявка не держала номер, свободных номеров категории «${roomLabel}» `;
      return (
        lead +
        `на ${stayDates} не осталось. ${verb}: предложите гостю другие даты или другую категорию, ` +
        `либо отклоните заявку.`
      );
    }
    return (
      `Свободных номеров категории «${roomLabel}» на ${stayDates} не осталось, хотя заявка ещё держит номер. ` +
      `Это перебронирование — разберитесь в шахматке, ${checkFirst}.`
    );
  }

  const missing =
    shortages.length > 0
      ? `на ${stayDates} не хватает номеров: ${shortagesLabel(catalog, shortages)}`
      : `на ${stayDates} не хватает номеров`;
  if (expired !== null) {
    const lead =
      action === "confirm"
        ? `Срок удержания ${expired}, и за это время номера заняли: `
        : `За время, пока заявка не держала номера, их заняли: `;
    return `${lead}${missing}. ${verb}: измените состав, предложите другие даты или отклоните заявку.`;
  }
  return (
    `${missing[0].toUpperCase()}${missing.slice(1)}. Заявка при этом ещё держит номера — это перебронирование: ` +
    `разберитесь в шахматке, ${checkFirst}.`
  );
}

/** Отказ по одному номеру заявки — что именно с ним не так, когда номеров несколько */
const ROOM_REFUSALS: Record<string, (capacity: number | undefined) => string> = {
  too_many_guests: (capacity) =>
    capacity ? `столько гостей не поместится — не больше ${capacity}` : "столько гостей не поместится",
  room_inactive: () => "категория снята с продажи — верните её в разделе «Номера» или выберите другую",
  service_inactive: () => "одна из услуг снята с предложения — верните её в разделе «Услуги» или уберите из номера",
  unknown_service: () => "одной из услуг больше нет — уберите её из номера",
  unknown_room: () => "такой категории нет — выберите другую",
};

/**
 * Отказ создания или правки заявки — словами. Номеров несколько: отказ по номеру начинается с
 * «Номер 2 · Люкс: …», по занятости — перечисляет все нехватки. Один номер — прежние тексты,
 * у занятости — с категорией.
 */
export function requestRefusal(catalog: Catalog, refusal: RefusalDetails, roomsCount: number, stayDates: string): string {
  const { error, roomIndex, roomId, shortages } = refusal;
  if (error === "unavailable") {
    if (roomsCount > 1 && shortages.length > 0) {
      return `На ${stayDates} не хватает номеров: ${shortagesLabel(catalog, shortages)}. Измените состав или даты.`;
    }
    const id = shortages[0]?.roomId ?? roomId;
    return id ? `На эти даты нет свободных номеров «${roomName(catalog, id)}».` : apiErrorMessage(error);
  }
  const perRoom = typeof error === "string" ? ROOM_REFUSALS[error] : undefined;
  if (roomsCount > 1 && perRoom && roomIndex !== undefined && roomId) {
    const capacity = catalog.rooms.find((r) => r.id === roomId)?.capacity;
    return `Номер ${roomIndex + 1} · ${roomName(catalog, roomId)}: ${perRoom(capacity)}.`;
  }
  return apiErrorMessage(error);
}
