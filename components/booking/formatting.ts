import type { PricingLine } from "@/lib/pricing";
import type { ResolvedRoom, Service, ServiceUnit } from "@/types";

/** Русские склонения и форматы дат, общие для полосы дат, списка номеров и итога. */

/** Число и слово держатся вместе на переносе строки: «2 часа», не «2» в конце строки и «часа» на новой */
export const NBSP = " ";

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
export const daysWord = (n: number) => plural(n, "день", "дня", "дней");
/** «1 место», «3 места», «5 мест» — вместимость номеров (задача 11) */
export const placesWord = (n: number) => plural(n, "место", "места", "мест");
/** «1 номер», «3 номера», «5 номеров» — заявка на несколько номеров (задача 11) */
export const roomsWord = (n: number) => plural(n, "номер", "номера", "номеров");
/** «1 услуга», «3 услуги», «5 услуг» — группа услуг в форме заявки */
export const servicesWord = (n: number) => plural(n, "услуга", "услуги", "услуг");
/** «1 вариант», «3 варианта», «5 вариантов» — подборка категорий в каталоге */
export const variantsWord = (n: number) => plural(n, "вариант", "варианта", "вариантов");

/** «30 дней», «1 день» */
export function daysLabel(n: number): string {
  return `${n}${NBSP}${daysWord(n)}`;
}
/** «1 категория номеров», «2 категории номеров», «5 категорий номеров» */
export const categoriesWord = (n: number) => plural(n, "категория", "категории", "категорий");
/** «1 новая заявка», «2 новые заявки», «5 новых заявок» — уведомление в админке (задача 7) */
export const newRequestsWord = (n: number) => plural(n, "новая заявка", "новые заявки", "новых заявок");

/**
 * «часа»/«часов» — не обычное счётное склонение (plural выше): фраза всегда стоит после
 * «в течение», а этот предлог требует родительного падежа у самого числительного, а не у
 * существительного при нём. Отсюда другая пара форм: «в течение двух часов» (родительный
 * множественного — числительное само в косвенном падеже), но «в течение одного часа»
 * (родительный единственного — «один» согласуется с «часа» как обычно). Раздельно не
 * запишешь: единственное число здесь только там, где число оканчивается на 1 (и не на 11).
 */
function responseHoursGenitive(n: number): "часа" | "часов" {
  const mod10 = n % 10;
  const mod100 = n % 100;
  return mod10 === 1 && mod100 !== 11 ? "часа" : "часов";
}

/**
 * Срок ответа словами для фразы «в течение …» — «в течение 2 часов», «в течение 1 часа».
 * Не то же самое, что несклоняемое «2 ч» в app/api/bookings/route.ts, но оба места обязаны
 * называть один и тот же срок одинаково, поэтому подпись здесь одна, а не собирается на
 * месте в каждом файле по-своему.
 */
export function responseTimeLabel(hours: number): string {
  return `${hours}${NBSP}${responseHoursGenitive(hours)}`;
}

/**
 * Родительный падеж — после «до» и «для»: «до 2 гостей», «для 3 гостей», «для 1 гостя»,
 * «для 21 гостя». Единственное число — у чисел на 1, кроме 11 (как «в течение 21 часа»).
 */
export const guestsGenitive = (n: number) => (n % 10 === 1 && n % 100 !== 11 ? "гостя" : "гостей");

/** Число гостей для фраз «для …» и «до …»: «3 гостей», «1 гостя». Число и слово не разрываются. */
export function guestsGenitiveLabel(n: number): string {
  return `${n}${NBSP}${guestsGenitive(n)}`;
}

/** «3 ночи», «1 ночь», «7 ночей» */
export function nightsLabel(n: number): string {
  return `${n}${NBSP}${nightsWord(n)}`;
}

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
 * Стоимость услуги словами для витрины и админки (шаг C3): бесплатная — «Бесплатно», без «0 ₽» и
 * способа расчёта; платная — как formatServicePrice. Расчёт заявки этого не касается.
 */
export function formatServiceCost(service: Pick<Service, "price" | "unit">): string {
  return service.price === 0 ? "Бесплатно" : formatServicePrice(service);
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

/**
 * Период с годом — для шапки шахматки: «26 сентября — 25 октября 2026», внутри одного месяца
 * «1–7 октября 2026», через Новый год год у обеих дат: «28 декабря 2026 — 10 января 2027».
 */
export function formatPeriod(from: string, to: string): string {
  const start = toDate(from);
  const end = toDate(to);
  const startYear = start.getUTCFullYear();
  const endYear = end.getUTCFullYear();
  if (startYear !== endYear) {
    return `${formatDateLong(from)}${NBSP}${startYear} — ${formatDateLong(to)}${NBSP}${endYear}`;
  }
  if (start.getUTCMonth() === end.getUTCMonth()) {
    return `${start.getUTCDate()}–${formatDateLong(to)}${NBSP}${endYear}`;
  }
  return `${formatDateLong(from)} — ${formatDateLong(to)}${NBSP}${endYear}`;
}

/**
 * Ночь проживания словами — «с 6 на 7 декабря», на стыке месяцев «с 31 декабря на 1 января».
 * Ночь называется датой, в которую она начинается (как в lib/availability.ts).
 */
export function formatNightLabel(night: string): string {
  const from = toDate(night);
  const to = new Date(from.getTime() + 24 * 60 * 60 * 1000);
  const toLabel = to.toLocaleDateString("ru-RU", { ...UTC, day: "numeric", month: "long" });
  if (from.getUTCMonth() === to.getUTCMonth()) return `с ${from.getUTCDate()} на ${toLabel}`;
  const fromLabel = from.toLocaleDateString("ru-RU", { ...UTC, day: "numeric", month: "long" });
  return `с ${fromLabel} на ${toLabel}`;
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

/**
 * Подпись строки расчёта — единственное место, где строки берут название номера/услуги
 * и единицу измерения. Общая для итоговой зоны виджета (PriceSummary) и карточки «Ваша
 * заявка» (BookingSummaryCard): вторая копия этой функции разошлась бы с первой при первой же
 * правке склонений.
 */
export function lineLabel(
  line: PricingLine,
  {
    room,
    services,
    nights,
    guests,
  }: { room: Pick<ResolvedRoom, "name"> | null; services: Service[]; nights: number; guests: number }
): string {
  if (line.kind === "room") {
    return `${room?.name ?? "Номер"} × ${line.quantity} ${nightsWord(line.quantity)}`;
  }

  const service = services.find((s) => s.id === line.serviceId);
  if (!service) return "Услуга";

  switch (service.unit) {
    case "per_night":
      return `${service.name} × ${nights} ${nightsWord(nights)}`;
    case "per_person":
      return `${service.name} × ${guests} ${guestsWord(guests)}`;
    case "per_person_per_night":
      return `${service.name} × ${guests} ${guestsWord(guests)} × ${nights} ${nightsWord(nights)}`;
    default:
      return service.name;
  }
}
