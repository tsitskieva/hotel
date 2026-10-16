/**
 * ПРЕЖНИЕ структурные расписания ресторана и завтрака — только для одноразового переноса в текстовые часы
 * (lib/db/restaurantHoursHandoff.ts). Сайт и админка эти данные больше НЕ читают: единственный источник — текст
 * (lib/restaurantHours.ts, таблица restaurant_hours). Модуль чистый, без базы.
 *
 * Прежняя модель: неделя из семи дней (индекс 0 — понедельник); день — `null` (не указано), часы `HH:MM`
 * (`closes <= opens` — закрытие на следующие сутки), выходной или круглосуточно. `legacyHoursText` превращает неделю в понятный текст без
 * потери смысла: дни, выходные, круглосуточная работа и закрытие на следующие сутки названы словами; не указанные дни не выводятся
 * (как и раньше на сайте).
 */

export type DayValue =
  | { state: "hours"; opens: string; closes: string }
  | { state: "closed" }
  | { state: "all_day" };

/** Семь дней, понедельник первым; `null` — не указано */
export type WeekSchedule = (DayValue | null)[];

export const WEEK_DAYS = 7;
export const emptyWeek = (): WeekSchedule => Array.from({ length: WEEK_DAYS }, () => null);
export const DAY_SHORT = ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"] as const;

const EN_DASH = "–";

export const weekIsEmpty = (week: WeekSchedule): boolean => week.every((day) => day === null);

function sameDay(a: DayValue | null, b: DayValue | null): boolean {
  if (a === null || b === null) return a === b;
  if (a.state !== b.state) return false;
  return a.state === "hours" && b.state === "hours" ? a.opens === b.opens && a.closes === b.closes : true;
}

/** Закрытие на следующие сутки: `closes <= opens` (строки `HH:MM` сравниваются как время) */
export const isOvernight = (opens: string, closes: string): boolean => closes <= opens;

/** «Каждый день»: все семь дней указаны и одинаковы */
const isUniform = (week: WeekSchedule): boolean => week.every((day) => day !== null && sameDay(day, week[0] ?? null));

interface DayGroup {
  days: number[];
  value: DayValue;
}

/** Подряд идущие дни с одним значением; не указанный день разрывает группу, перенос через неделю (Вс–Пн) не склеивается */
function groupDays(week: WeekSchedule): DayGroup[] {
  const groups: DayGroup[] = [];
  week.forEach((day, index) => {
    if (day === null) return;
    const last = groups[groups.length - 1];
    if (last && last.days[last.days.length - 1] === index - 1 && sameDay(last.value, day)) last.days.push(index);
    else groups.push({ days: [index], value: day });
  });
  return groups;
}

/** «Пн», «Пн, Вт», «Пн–Ср» */
function dayRangeLabel(days: readonly number[]): string {
  const first = days[0]!;
  const last = days[days.length - 1]!;
  if (days.length === 1) return DAY_SHORT[first]!;
  if (days.length === 2) return `${DAY_SHORT[first]}, ${DAY_SHORT[last]}`;
  return `${DAY_SHORT[first]}${EN_DASH}${DAY_SHORT[last]}`;
}

function part(label: string, everyDay: boolean, value: DayValue): string {
  if (value.state === "all_day") return everyDay ? "Круглосуточно" : `${label} круглосуточно`;
  if (value.state === "closed") return everyDay ? "Выходной ежедневно" : `${label} — выходной`;
  const range = `${value.opens}${EN_DASH}${value.closes}`;
  return `${label} ${range}${isOvernight(value.opens, value.closes) ? ` (до ${value.closes} следующего дня)` : ""}`;
}

/**
 * Неделя → текст: «Ежедневно 07:30–23:00»; «Пн–Чт 12:00–23:00; Пт, Сб 12:00–01:00 (до 01:00 следующего дня); Вс — выходной»;
 * «Круглосуточно». Группы разделены «; ». Неделя без единого дня — пустая строка.
 */
export function legacyHoursText(week: WeekSchedule): string {
  if (weekIsEmpty(week)) return "";
  if (isUniform(week)) return part("Ежедневно", true, week[0]!);
  return groupDays(week)
    .map((group) => part(dayRangeLabel(group.days), false, group.value))
    .join("; ");
}
