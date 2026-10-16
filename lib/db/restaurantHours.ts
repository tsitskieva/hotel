import type Database from "better-sqlite3";
import { HOURS_KEYS, checkHoursField, type HoursKey } from "@/lib/restaurantHours";

/**
 * Часы работы ресторана и завтрака (таблица restaurant_hours): единственный писатель. Соединение — параметр, модуль НЕ ИМПОРТИРУЕТ
 * `@/lib/db` (как остальные модули записи и переходы при открытии базы). Сайт и админка читают через lib/restaurant.ts.
 *
 * ОДИН ЧЕРНОВИК на оба поля и одно явное сохранение. Запись — одна транзакция BEGIN IMMEDIATE:
 * - версия (`revision`) сверяется с той, с которой открыт экран: не совпала — `stale`, ничего не пишется, ответ несёт актуальные
 *   значения. Версия — монотонный счётчик: растёт на единицу при каждой изменившей записи (очистка поля — тоже) и не возвращается,
 *   поэтому «заменить сохранённое моим» по версии из ответа повторно проверяется здесь же: если между конфликтом и заменой была ещё
 *   одна запись, версия уже другая — снова `stale`;
 * - поле, которого в запросе нет, не трогается (завтрак, выключенный студией, хранит своё значение);
 * - текст нормализуется и проверяется (lib/restaurantHours.ts): больше 80 символов — отказ, кроме значения, равного уже сохранённому
 *   (перенесённое длинное значение); отказ ничего не пишет;
 * - то же содержимое — успех без роста версии; строка в пустой базе создаётся только изменившей записью, пустые значения её не создают.
 * Текст не интерпретируется как время или расписание.
 */

export interface HoursSnapshot {
  restaurant: string;
  breakfast: string;
  /** Версия; «0» — ничего не сохранялось и не переносилось */
  version: string;
}

interface Row {
  restaurant: string;
  breakfast: string;
  revision: number;
}

export function readHours(database: Database.Database): HoursSnapshot {
  const row = database.prepare("SELECT restaurant, breakfast, revision FROM restaurant_hours WHERE id = 1").get() as Row | undefined;
  return { restaurant: row?.restaurant ?? "", breakfast: row?.breakfast ?? "", version: String(row?.revision ?? 0) };
}

export type HoursInput = Partial<Record<HoursKey, string>>;

export type HoursWrite =
  | ({ ok: true } & HoursSnapshot)
  | ({ ok: false; error: "stale" } & HoursSnapshot)
  | ({ ok: false; error: "invalid_fields"; fields: Partial<Record<HoursKey, "too_long">> } & HoursSnapshot);

export function replaceHours(database: Database.Database, input: HoursInput, expectedVersion: string): HoursWrite {
  return database
    .transaction((): HoursWrite => {
      const current = readHours(database);
      if (current.version !== expectedVersion) return { ok: false, error: "stale", ...current };

      const next = { restaurant: current.restaurant, breakfast: current.breakfast };
      const fields: Partial<Record<HoursKey, "too_long">> = {};
      for (const key of HOURS_KEYS) {
        const raw = input[key];
        if (raw === undefined) continue;
        const checked = checkHoursField(raw, current[key]);
        if (checked.ok) next[key] = checked.value;
        else fields[key] = checked.error;
      }
      if (Object.keys(fields).length > 0) return { ok: false, error: "invalid_fields", fields, ...current };

      if (next.restaurant === current.restaurant && next.breakfast === current.breakfast) return { ok: true, ...current };

      database
        .prepare(
          `INSERT INTO restaurant_hours (id, restaurant, breakfast, revision) VALUES (1, @restaurant, @breakfast, 1)
           ON CONFLICT(id) DO UPDATE SET restaurant = @restaurant, breakfast = @breakfast, revision = revision + 1`
        )
        .run(next);
      return { ok: true, ...readHours(database) };
    })
    .immediate();
}
