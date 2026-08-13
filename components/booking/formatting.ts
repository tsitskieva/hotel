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
export const roomsWord = (n: number) => plural(n, "номер", "номера", "номеров");
/** Согласуется с roomsWord: «1 номер доступен», «2 номера доступны», «5 номеров доступно» */
export const availableWord = (n: number) => plural(n, "доступен", "доступны", "доступно");
export const variantsWord = (n: number) => plural(n, "вариант", "варианта", "вариантов");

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

function toDate(value: string): Date {
  return new Date(`${value}T00:00:00`);
}

/** «12–15 июня» внутри одного месяца, «28 июня – 3 июля» на стыке месяцев. */
export function formatDateRange(checkIn: string, checkOut: string): string {
  const from = toDate(checkIn);
  const to = toDate(checkOut);
  const sameMonth = from.getMonth() === to.getMonth() && from.getFullYear() === to.getFullYear();
  const toLabel = to.toLocaleDateString("ru-RU", { day: "numeric", month: "long" });

  if (sameMonth) return `${from.getDate()}–${toLabel}`;

  const fromLabel = from.toLocaleDateString("ru-RU", { day: "numeric", month: "long" });
  return `${fromLabel} – ${toLabel}`;
}

/** Дата в том же виде, в каком её показывает поле ввода: 12.06.2026 */
export function formatDate(value: string): string {
  return toDate(value).toLocaleDateString("ru-RU");
}

export function todayISO(): string {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}
