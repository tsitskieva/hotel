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

/**
 * Поля с числом: значение одно, форма зависит от фразы. Само по себе поле стоит в счётной форме («2 часа», «5 номеров»), а после слова,
 * требующего родительного падежа, — в родительном («до 2 номеров», «в течение 2 часов»). Текст владельца заранее неизвестен, поэтому
 * форму выбирает подстановка (lib/documentBody.ts). Число читается из значения: снимки старых редакций записаны в родительном падеже.
 */
const COUNT_FIELDS: Partial<Record<DocumentFieldKey, { one: string; few: string; many: string; genitiveOne: string; genitiveMany: string }>> = {
  max_rooms: { one: "номер", few: "номера", many: "номеров", genitiveOne: "номера", genitiveMany: "номеров" },
  response_time: { one: "час", few: "часа", many: "часов", genitiveOne: "часа", genitiveMany: "часов" },
  guest_link_days: { one: "день", few: "дня", many: "дней", genitiveOne: "дня", genitiveMany: "дней" },
};

/** Слова перед числом, требующие родительного падежа */
const GENITIVE_BEFORE = /(?:^|[^\p{L}])(?:до|от|для|без|кроме|сверх|после|около|течение|течении|истечения|истечении|протяжении|пределах|более|менее|свыше|позднее|раньше)\s+$/iu;

/** Значение поля с числом в счётной форме: «1 час», «2 часа», «5 часов» */
export function countFieldValue(key: DocumentFieldKey, count: number): string {
  const forms = COUNT_FIELDS[key];
  if (!forms) return String(count);
  const mod10 = count % 10;
  const mod100 = count % 100;
  if (mod10 === 1 && mod100 !== 11) return `${count} ${forms.one}`;
  return `${count} ${mod10 >= 2 && mod10 <= 4 && !(mod100 >= 12 && mod100 <= 14) ? forms.few : forms.many}`;
}

/** Значение поля в тексте: `before` — текст строки перед полем. Поля без числа и значения без числа возвращаются как есть */
export function fieldValueInPhrase(key: DocumentFieldKey, value: string, before: string): string {
  const forms = COUNT_FIELDS[key];
  const number = /^\d+/.exec(value.trim());
  if (!forms || !number) return value;
  const count = Number(number[0]);
  if (!GENITIVE_BEFORE.test(before)) return countFieldValue(key, count);
  return `${count} ${count % 10 === 1 && count % 100 !== 11 ? forms.genitiveOne : forms.genitiveMany}`;
}

export const isDocumentFieldKey = (key: unknown): key is DocumentFieldKey => typeof key === "string" && LABELS.has(key);
export const documentFieldLabel = (key: DocumentFieldKey): string => LABELS.get(key) as string;
