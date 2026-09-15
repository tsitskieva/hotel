import { format } from "date-fns";

/**
 * Календарная дата в формате полей брони (ГГГГ-ММ-ДД) по местному времени сервера.
 * Не `toISOString()`: тот отдаёт дату в UTC, и в первые часы суток по Москве «сегодня»
 * оказалось бы вчерашним днём — дашборд показал бы чужие заезды.
 */
export function toISODate(date: Date): string {
  return format(date, "yyyy-MM-dd");
}
