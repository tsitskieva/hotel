/**
 * Часы работы ресторана и завтрака — две строки обычного текста. Чистый модуль: без базы, без React; его читают сервер, браузер
 * (админка) и проверки. Текст НЕ разбирается и не интерпретируется: это не расписание, а подпись, которую владелец пишет так, как её
 * должны видеть гости («Ежедневно 07:30–23:00»), и сайт показывает её как есть. Пустая строка — «не указано», факта на сайте нет.
 *
 * Правила поля: одна строка, не больше `HOURS_MAX` символов (считаются символы, а не байты; клиент и сервер — одни и те же функции).
 * Исключение — значения, перенесённые из прежних структурных расписаний (lib/db/restaurantHoursHandoff.ts): если полное и точное
 * представление длиннее лимита, оно сохраняется целиком, не обрезается, а лимит применяется только тогда, когда владелец это значение
 * меняет (`checkHoursField`: неизменённое значение проходит всегда).
 */

export const HOURS_MAX = 80;

export type HoursKey = "restaurant" | "breakfast";
export const HOURS_KEYS: readonly HoursKey[] = ["restaurant", "breakfast"];

/** Подсказки в полях админки */
export const HOURS_PLACEHOLDERS: Record<HoursKey, string> = {
  restaurant: "Ежедневно 07:30–23:00",
  breakfast: "Ежедневно 07:30–11:00",
};

export const HOURS_ERROR_TEXT = `Не больше ${HOURS_MAX} символов.`;

/** Символы строки (кодовые точки, а не UTF-16), как их видит человек */
export const hoursLength = (text: string): number => [...text].length;

/**
 * Приведение ввода к хранимому виду: управляющие и форматирующие символы (переводы строк, табуляция, направляющие) — пробелами,
 * повторные пробелы сжаты, края обрезаны. Больше ничего не меняется: ни регистр, ни тире, ни цифры.
 */
export function normalizeHoursText(input: string): string {
  return input.replace(/[\p{Cc}\p{Cf}]/gu, " ").replace(/\s+/g, " ").trim();
}

export type HoursFieldCheck = { ok: true; value: string } | { ok: false; error: "too_long" };

/**
 * Проверка одного поля. `stored` — значение, которое сейчас сохранено: если ввод после нормализации ему равен, он проходит при любой
 * длине (перенесённое длинное значение не мешает сохранить соседнее поле и не обрезается). Иное значение длиннее лимита — отказ.
 */
export function checkHoursField(input: string, stored: string): HoursFieldCheck {
  const value = normalizeHoursText(input);
  if (value === stored || hoursLength(value) <= HOURS_MAX) return { ok: true, value };
  return { ok: false, error: "too_long" };
}

/** Сохранённое значение длиннее лимита: оно перенесено из прежнего расписания, админка скажет об этом словами */
export const isOverLimit = (text: string): boolean => hoursLength(text) > HOURS_MAX;
