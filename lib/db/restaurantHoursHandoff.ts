import type Database from "better-sqlite3";
import { emptyWeek, legacyHoursText, type DayValue, type WeekSchedule } from "@/lib/restaurantSchedule";

/**
 * Одноразовый перенос прежних структурных расписаний ресторана и завтрака (restaurant_schedule_days) в текстовые часы
 * (restaurant_hours) при открытии базы. Вызывается из lib/db.ts; модуль НЕ ИМПОРТИРУЕТ `@/lib/db` (соединение — параметр).
 *
 * Правила:
 * - переносится, только если в прежних таблицах есть данные И строки restaurant_hours ещё нет. Строка есть → ничего не делается:
 *   правки владельца не перезаписываются, а очищенное им поле не восстанавливается (очистка не удаляет строку, а растит версию);
 * - пустая база (нет прежних данных) строку не получает: расписаний автоматически не появляется; перенос, давший два пустых текста,
 *   строку тоже не создаёт;
 * - смысл сохраняется (дни, выходные, круглосуточно, закрытие на следующие сутки словами: lib/restaurantSchedule.ts, legacyHoursText).
 *   Если точный текст длиннее 80 символов, он сохраняется ПОЛНОСТЬЮ, без обрезки (лимит применяется при редактировании, см.
 *   lib/restaurantHours.ts);
 * - перенос — одна транзакция BEGIN IMMEDIATE с повторной проверкой: несколько процессов, открывших базу разом, дают одну запись;
 * - прежние таблицы не удаляются и не меняются (откат на прежний код продолжает их читать), но сайт и админка их больше не читают.
 * Метки в `legacy_handoff` нет: признак «перенесено» — сама строка restaurant_hours.
 */

interface LegacyRow {
  schedule: string;
  day: number;
  state: string;
  opens: string | null;
  closes: string | null;
}

const TIME = /^\d\d:\d\d$/;

function tableExists(database: Database.Database, name: string): boolean {
  return Boolean(database.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name));
}

function legacyWeeks(rows: LegacyRow[]): Record<"restaurant" | "breakfast", WeekSchedule> {
  const weeks = { restaurant: emptyWeek(), breakfast: emptyWeek() };
  for (const row of rows) {
    if ((row.schedule !== "restaurant" && row.schedule !== "breakfast") || row.day < 1 || row.day > 7) continue;
    let value: DayValue | null = null;
    if (row.state === "hours" && row.opens && row.closes && TIME.test(row.opens) && TIME.test(row.closes)) value = { state: "hours", opens: row.opens, closes: row.closes };
    else if (row.state === "closed" || row.state === "all_day") value = { state: row.state };
    if (value) weeks[row.schedule][row.day - 1] = value;
  }
  return weeks;
}

export function handoffRestaurantHours(database: Database.Database): void {
  if (!tableExists(database, "restaurant_hours") || !tableExists(database, "restaurant_schedule_days")) return;
  const done = () => Boolean(database.prepare("SELECT 1 FROM restaurant_hours WHERE id = 1").get());
  if (done()) return;
  const rows = database.prepare("SELECT schedule, day, state, opens, closes FROM restaurant_schedule_days ORDER BY schedule, day").all() as LegacyRow[];
  if (rows.length === 0) return;
  const weeks = legacyWeeks(rows);
  const restaurant = legacyHoursText(weeks.restaurant);
  const breakfast = legacyHoursText(weeks.breakfast);
  if (!restaurant && !breakfast) return;
  database
    .transaction(() => {
      if (done()) return;
      database.prepare("INSERT INTO restaurant_hours (id, restaurant, breakfast, revision) VALUES (1, ?, ?, 1)").run(restaurant, breakfast);
    })
    .immediate();
}
