import type { DocumentFieldValues } from "@/lib/documentFields";

/**
 * С какими редакциями документов согласился гость (задание docs/footer-docs, п. 7). Без базы и zod: модуль импортирует и форма заявки.
 *
 * Запись лежит в bookings.document_acceptance первой строки заявки — один раз на заявку, сколько бы в ней ни было номеров. fieldValues —
 * значения полей, которые страница документа показывала в момент отправки, а не снимок редакции на дату её публикации.
 */

export const CONSENT_ROLES = ["booking_terms", "consent"] as const;
export type ConsentRole = (typeof CONSENT_ROLES)[number];

/** Номера редакций, показанных гостю на шаге проверки */
export type AcceptedEditions = Record<ConsentRole, number>;

/** Документ у галочки: что показать гостю и какой номер прислать */
export interface ConsentDocument {
  role: ConsentRole;
  editionId: number;
  title: string;
  /** «Редакция от …» */
  editionLine: string;
  href: string;
}
export type ConsentDocuments = Record<ConsentRole, ConsentDocument>;

/** Блок «Документы» в карточке заявки */
export type RequestDocumentsView =
  | { state: "accepted"; documents: { title: string; editionLine: string; href: string }[] }
  /** Заявка с сайта без записи: «Согласие дано до учёта редакций». Новую такую сервер не принимает: это заявки до обязательной записи и времени отката */
  | { state: "before_tracking" }
  /** Запись есть, но её не прочитать: утверждать что-либо о согласии нельзя */
  | { state: "unreadable" };

export interface AcceptedDocument {
  role: ConsentRole;
  editionId: number;
  fieldValues: DocumentFieldValues;
}

const isEditionNumber = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) > 0;

/** Поле `acceptedEditions` тела заявки, обязательное. `missing` — форма, открытая до этапа 3, такого поля не знает */
export function parseAcceptedEditions(body: unknown): { ok: true; value: AcceptedEditions } | { ok: false; reason: "missing" | "invalid" } {
  const raw = typeof body === "object" && body !== null ? (body as { acceptedEditions?: unknown }).acceptedEditions : undefined;
  if (raw === undefined) return { ok: false, reason: "missing" };
  if (typeof raw !== "object" || raw === null || Object.keys(raw).length !== CONSENT_ROLES.length) return { ok: false, reason: "invalid" };
  const { booking_terms, consent } = raw as Partial<AcceptedEditions>;
  return isEditionNumber(booking_terms) && isEditionNumber(consent) ? { ok: true, value: { booking_terms, consent } } : { ok: false, reason: "invalid" };
}

const isAcceptedDocument = (entry: unknown): entry is AcceptedDocument => {
  if (typeof entry !== "object" || entry === null) return false;
  const { role, editionId, fieldValues } = entry as Partial<AcceptedDocument>;
  return CONSENT_ROLES.includes(role as ConsentRole) && Number.isInteger(editionId) && typeof fieldValues === "object" && fieldValues !== null;
};

/** Запись из базы. Пусто или не разобрать — null: заявка без записи о редакциях */
export function parseAcceptance(json: string | null): AcceptedDocument[] | null {
  if (!json) return null;
  try {
    const parsed: unknown = JSON.parse(json);
    return Array.isArray(parsed) && parsed.length > 0 && parsed.every(isAcceptedDocument) ? parsed : null;
  } catch {
    return null;
  }
}
