import path from "node:path";
import Database from "better-sqlite3";
import { DB_PATH } from "@/lib/db/path";
import { maintenanceSchemaProblem } from "@/lib/db/mediaMaintenance";
import { getMediaDir } from "@/lib/media/mediaDir";

/**
 * Общее для скриптов обслуживания изображений (media:cleanup, media:backup, media:verify,
 * media:restore). Они открывают базу напрямую по DATABASE_PATH и НЕ импортируют `@/lib/db`:
 * миграций и переходов при запуске скрипта не происходит — на непереведённой базе скрипт
 * отказывает. Какие база и папка используются, печатается первой строкой.
 */

export function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

/** Аргументы строго: только известные флаги, значения через «=»; иначе отказ, а не молчание */
export function parseArgs(argv: string[], flags: string[], values: string[]): { flags: Set<string>; values: Record<string, string> } {
  const found = new Set<string>();
  const given: Record<string, string> = {};
  for (const arg of argv) {
    const [name, ...rest] = arg.split("=");
    if (flags.includes(arg)) found.add(arg);
    else if (values.includes(name!) && rest.length > 0 && rest.join("=") !== "") given[name!] = rest.join("=");
    else fail(`Неизвестный или неполный аргумент: ${arg}\nДопустимо: ${[...flags, ...values.map((v) => `${v}=…`)].join(" ")}`);
  }
  return { flags: found, values: given };
}

export function openMaintenanceDb(): { db: Database.Database; dbPath: string; mediaDir: string } {
  const dbPath = path.resolve(DB_PATH);
  const mediaDir = getMediaDir();
  console.log(`База: ${dbPath}\nФото: ${mediaDir}\n`);
  let db: Database.Database;
  try {
    db = new Database(dbPath, { fileMustExist: true });
  } catch {
    return fail(`Нет файла базы ${dbPath}. Путь задаётся DATABASE_PATH.`);
  }
  const problem = maintenanceSchemaProblem(db);
  if (problem) {
    db.close();
    return fail(`Отказ: ${problem}`);
  }
  return { db, dbPath, mediaDir };
}
