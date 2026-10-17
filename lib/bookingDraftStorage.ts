import { EMPTY_CONTACT, MAX_GUESTS_OF_KIND, makeParty, type DraftRoom, type DraftState, type DraftStep, type DraftStay } from "@/lib/bookingDraft";

/**
 * Черновик и итог заявки в sessionStorage текущей вкладки (страница `/booking`). Чистые функции:
 * сериализация и разбор с проверкой формы — читать из хранилища можно что угодно (старая версия
 * страницы, правка вручную, обрыв записи), и любое несоответствие означает «черновика нет», а не
 * ошибку. Согласия сюда не попадают намеренно: отметка ставится гостем заново на каждой проверке.
 * Цены и наличие не хранятся вовсе — после восстановления страница считает и проверяет их заново.
 */

export const DRAFT_STORAGE_KEY = "panorama:booking-draft";
export const RESULT_STORAGE_KEY = "panorama:booking-result";

const VERSION = 1;
const STEPS: readonly DraftStep[] = ["placement", "extras", "review"];
const MAX_ROOMS = 20;
const MAX_SERVICES = 50;
const KEY_PATTERN = /^r(\d{1,6})$/;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

interface StoredDraft {
  v: typeof VERSION;
  stay: { checkIn: string | null; checkOut: string | null; party: { adults: number; children: number } | null };
  rooms: DraftRoom[];
  step: DraftStep;
  nextKey: number;
  contact: { name: string; phone: string; email: string };
}

export function serializeDraft(state: DraftState): StoredDraft {
  return {
    v: VERSION,
    stay: { checkIn: state.stay.checkIn, checkOut: state.stay.checkOut, party: state.stay.party },
    rooms: state.rooms.map(({ key, roomId, adults, children, services }) => ({ key, roomId, adults, children, services: [...services] })),
    step: state.step,
    nextKey: state.nextKey,
    contact: { ...state.contact },
  };
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const isCount = (value: unknown, max = MAX_GUESTS_OF_KIND): value is number => Number.isInteger(value) && (value as number) >= 0 && (value as number) <= max;
const isText = (value: unknown, max: number): value is string => typeof value === "string" && value.length <= max;

function isRealDate(value: unknown): value is string {
  if (typeof value !== "string" || !ISO_DATE.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function parseStay(raw: unknown): DraftStay | null {
  if (!isRecord(raw)) return null;
  const { checkIn, checkOut, party } = raw;
  const datesOk = checkIn === null && checkOut === null ? true : isRealDate(checkIn) && isRealDate(checkOut) && checkIn < checkOut;
  if (!datesOk) return null;
  let parsedParty = null;
  if (party !== null) {
    if (!isRecord(party) || !isCount(party.adults) || !isCount(party.children)) return null;
    parsedParty = makeParty(party.adults, party.children);
    if (!parsedParty) return null;
  }
  return { checkIn: checkIn as string | null, checkOut: checkOut as string | null, party: parsedParty };
}

/** Черновик из хранилища: разобранное состояние или null, если данные негодны. Убранные номера не хранятся */
export function parseStoredDraft(raw: unknown): DraftState | null {
  if (!isRecord(raw) || raw.v !== VERSION) return null;
  const stay = parseStay(raw.stay);
  if (!stay) return null;
  if (!STEPS.includes(raw.step as DraftStep)) return null;
  if (!Array.isArray(raw.rooms) || raw.rooms.length > MAX_ROOMS) return null;

  const rooms: DraftRoom[] = [];
  const seen = new Set<string>();
  let maxKey = 0;
  for (const item of raw.rooms) {
    if (!isRecord(item)) return null;
    const { key, roomId, adults, children, services } = item;
    const match = typeof key === "string" ? KEY_PATTERN.exec(key) : null;
    if (!match || seen.has(key as string)) return null;
    if (!isText(roomId, 64) || !roomId || !isCount(adults) || !isCount(children)) return null;
    if (!Array.isArray(services) || services.length > MAX_SERVICES || !services.every((id) => isText(id, 100) && id !== "")) return null;
    if (new Set(services).size !== services.length) return null;
    seen.add(key as string);
    maxKey = Math.max(maxKey, Number(match[1]));
    rooms.push({ key: key as string, roomId, adults, children, services: services as string[] });
  }

  const nextKey = raw.nextKey;
  if (!Number.isInteger(nextKey) || (nextKey as number) <= maxKey || (nextKey as number) > 1_000_000) return null;

  const contact = raw.contact;
  if (!isRecord(contact) || !isText(contact.name, 200) || !isText(contact.phone, 200) || !isText(contact.email, 200)) return null;

  return {
    stay,
    rooms,
    step: raw.step as DraftStep,
    removed: [],
    nextKey: nextKey as number,
    contact: { ...EMPTY_CONTACT, name: contact.name, phone: contact.phone, email: contact.email },
  };
}

// ── Итог отправки ─────────────────────────────────────────────────────────────

/** Что страница «Заявка отправлена» знает после обновления: только ответ сервера и дата/состав заявки */
export interface StoredResult {
  v: typeof VERSION;
  id: number;
  status: string;
  total: number;
  message: string;
  requestToken: string | null;
  emailSentTo: string | null;
  checkIn: string;
  checkOut: string;
  roomsCount: number;
  guestsCount: number;
}

export function parseStoredResult(raw: unknown): StoredResult | null {
  if (!isRecord(raw) || raw.v !== VERSION) return null;
  const { id, status, total, message, requestToken, emailSentTo, checkIn, checkOut, roomsCount, guestsCount } = raw;
  if (!Number.isInteger(id) || (id as number) <= 0 || !isText(status, 30) || !Number.isFinite(total) || (total as number) < 0) return null;
  if (!isText(message, 2000) || !(requestToken === null || isText(requestToken, 200)) || !(emailSentTo === null || isText(emailSentTo, 200))) return null;
  if (!isRealDate(checkIn) || !isRealDate(checkOut) || !isCount(roomsCount, 100) || !isCount(guestsCount, 1000)) return null;
  return { v: VERSION, id: id as number, status, total: total as number, message, requestToken, emailSentTo, checkIn, checkOut, roomsCount, guestsCount };
}

// ── sessionStorage (может не быть или бросать: приватный режим, запрет, переполнение) ──────────

export function readSession(key: string): unknown {
  try {
    const raw = window.sessionStorage.getItem(key);
    return raw === null ? null : JSON.parse(raw);
  } catch {
    return null;
  }
}

export function writeSession(key: string, value: unknown): void {
  try {
    window.sessionStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Без хранилища страница работает как раньше, просто без восстановления
  }
}

export function clearSession(key: string): void {
  try {
    window.sessionStorage.removeItem(key);
  } catch {
    // см. writeSession
  }
}
