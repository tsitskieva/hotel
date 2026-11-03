/**
 * Поля-подстановки документов: состав и подписи. Без базы — кнопку «Вставить поле» рисует браузер. Значения считает
 * lib/documentFieldValues.ts.
 */

export const DOCUMENT_FIELDS = [
  { key: "name", label: "Наименование" },
  { key: "form", label: "Форма организации" },
  { key: "inn", label: "ИНН" },
  { key: "kpp", label: "КПП" },
  { key: "state_number", label: "ОГРН/ОГРНИП" },
  { key: "legal_address", label: "Юридический адрес" },
  { key: "email", label: "Почта" },
  { key: "phone", label: "Телефон" },
  { key: "domain", label: "Домен сайта" },
  { key: "hotel_name", label: "Название отеля" },
  { key: "hotel_address", label: "Адрес отеля" },
  { key: "max_rooms", label: "Лимит номеров в заявке" },
  { key: "request_hours", label: "Часы разбора заявок" },
  { key: "timezone", label: "Часовой пояс отеля" },
  { key: "response_time", label: "Срок ответа на заявку" },
  { key: "check_in", label: "Время заезда" },
  { key: "check_out", label: "Время выезда" },
  { key: "guest_link_days", label: "Срок ссылки на заявку" },
] as const;

export type DocumentFieldKey = (typeof DOCUMENT_FIELDS)[number]["key"];
export type DocumentFieldValues = Partial<Record<DocumentFieldKey, string>>;

const LABELS = new Map<string, string>(DOCUMENT_FIELDS.map((field) => [field.key, field.label]));

export const isDocumentFieldKey = (key: unknown): key is DocumentFieldKey => typeof key === "string" && LABELS.has(key);
export const documentFieldLabel = (key: DocumentFieldKey): string => LABELS.get(key) as string;
