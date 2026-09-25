/**
 * Разбор ошибок полей из ответа ручки. Обе ручки заявок отвечают на непрошедшую проверку
 * `{ error: "invalid_input", details: <zod flatten()> }`, и в details уже лежит разбор по
 * полям — форма его просто не читала и показывала одну общую строку «Не удалось отправить
 * заявку». Гость из неё не понимает, что именно исправить.
 *
 * Ответ приходит с сервера, но формой ему доверять нельзя больше, чем любому другому вводу:
 * берём только строки и только из ожидаемой формы, всё остальное молча игнорируем.
 */
export type FieldErrors = Partial<Record<string, string>>;

export function fieldErrors(data: unknown): FieldErrors {
  const details = (data as { details?: { fieldErrors?: unknown } } | null)?.details?.fieldErrors;
  if (!details || typeof details !== "object") return {};

  const result: FieldErrors = {};
  for (const [field, messages] of Object.entries(details as Record<string, unknown>)) {
    const first = Array.isArray(messages) ? messages[0] : messages;
    if (typeof first === "string" && first) result[field] = first;
  }
  return result;
}
