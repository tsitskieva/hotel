import type { Service, ServiceUnit } from "@/types";

/** Русские склонения и форматы дат, общие для полосы дат, списка номеров и итога. */

function plural(n: number, one: string, few: string, many: string): string {
  const mod10 = n % 10;
  const mod100 = n % 100;
  if (mod10 === 1 && mod100 !== 11) return one;
  if (mod10 >= 2 && mod10 <= 4 && !(mod100 >= 12 && mod100 <= 14)) return few;
  return many;
}

export const nightsWord = (n: number) => plural(n, "ночь", "ночи", "ночей");
export const adultsWord = (n: number) => plural(n, "взрослый", "взрослых", "взрослых");
export const childrenWord = (n: number) => plural(n, "ребёнок", "ребёнка", "детей");
export const guestsWord = (n: number) => plural(n, "гость", "гостя", "гостей");
/** «1 категория номеров», «2 категории номеров», «5 категорий номеров» */
export const categoriesWord = (n: number) => plural(n, "категория", "категории", "категорий");

/** Родительный падеж — после «до» и «для»: «до 2 гостей», «для 3 гостей», «для 1 гостя». */
export const guestsGenitive = (n: number) => (n === 1 ? "гостя" : "гостей");

/** Для подписей и резюме: нулевых детей не показываем, строка короче. */
export function guestsLabel(adults: number, children: number): string {
  const base = `${adults} ${adultsWord(adults)}`;
  return children > 0 ? `${base}, ${children} ${childrenWord(children)}` : base;
}

/** Для полосы дат: обе категории видны всегда — поле показывает, что именно можно менять. */
export function guestsLabelFull(adults: number, children: number): string {
  return `${adults} ${adultsWord(adults)}, ${children} ${childrenWord(children)}`;
}

export function formatPrice(value: number): string {
  return `${value.toLocaleString("ru-RU")} ₽`;
}

/** Разовая услуга подписи не требует — цена без пояснения и так читается как разовая. */
const serviceUnitLabel: Record<ServiceUnit, string> = {
  once: "",
  per_night: "за ночь",
  per_person: "с человека",
  per_person_per_night: "с человека за ночь",
};

/**
 * Цена доп. услуги ровно в том виде, в каком её видит гость в форме бронирования.
 * Единственная точка форматирования: форма и страница /services берут строку отсюда,
 * поэтому показать гостю две разные цены одной услуги нельзя.
 */
export function formatServicePrice(service: Pick<Service, "price" | "unit">): string {
  const unit = serviceUnitLabel[service.unit];
  return unit ? `${formatPrice(service.price)} ${unit}` : formatPrice(service.price);
}

/**
 * Календарные даты проживания печатаются мимо всех часовых поясов — и сервера, и браузера.
 * Дата «21 сентября» не момент времени: у неё нет часа, и сдвинуться на 20-е она не должна
 * ни при каком поясе. Поэтому разбор — полночь UTC, а печать — всегда с `timeZone: "UTC"`
 * и через `getUTC*`. Локальная полночь тоже читается обратно правильно, но только пока
 * разбор и печать идут в одном и том же поясе, а это условие легко потерять при правке.
 */
const UTC = { timeZone: "UTC" } as const;

function toDate(value: string): Date {
  return new Date(`${value}T00:00:00Z`);
}

/** «12–15 июня» внутри одного месяца, «28 июня – 3 июля» на стыке месяцев. */
export function formatDateRange(checkIn: string, checkOut: string): string {
  const from = toDate(checkIn);
  const to = toDate(checkOut);
  const sameMonth = from.getUTCMonth() === to.getUTCMonth() && from.getUTCFullYear() === to.getUTCFullYear();
  const toLabel = to.toLocaleDateString("ru-RU", { ...UTC, day: "numeric", month: "long" });

  if (sameMonth) return `${from.getUTCDate()}–${toLabel}`;

  const fromLabel = from.toLocaleDateString("ru-RU", { ...UTC, day: "numeric", month: "long" });
  return `${fromLabel} – ${toLabel}`;
}

/** Одна дата словами: «12 июня». Для фраз, где цифры через точку читались бы хуже. */
export function formatDateLong(value: string): string {
  return toDate(value).toLocaleDateString("ru-RU", { ...UTC, day: "numeric", month: "long" });
}

/** Дата в том же виде, в каком её показывает поле ввода: 12.06.2026 */
export function formatDate(value: string): string {
  return toDate(value).toLocaleDateString("ru-RU", UTC);
}

const SHORT_MONTHS = [
  "янв", "фев", "мар", "апр", "май", "июн",
  "июл", "авг", "сен", "окт", "ноя", "дек",
];

/** Короткий читаемый формат для полей выбора дат: «25 сен 2026». */
export function formatDateShort(value: string): string {
  const date = toDate(value);
  return `${date.getUTCDate()} ${SHORT_MONTHS[date.getUTCMonth()]} ${date.getUTCFullYear()}`;
}
