import fs from "node:fs";
import os from "node:os";
import path from "node:path";

/**
 * Защита сценариев, которые пишут в базу: подключается ПЕРВЫМ импортом (до `@/lib/db`, который при
 * загрузке открывает базу и гоняет миграции). Сценарий идёт только через свою проверку
 * (`npm run check:…`) на копии во временной папке ОС; запущенный напрямую без DATABASE_PATH он
 * тихо писал бы в рабочую data/hotel.db. Нет пути или он вне временной папки — отказ до открытия
 * какой-либо базы (код 2).
 */
const given = process.env.DATABASE_PATH;

function real(p: string): string {
  const resolved = path.resolve(p);
  try {
    return path.join(fs.realpathSync(path.dirname(resolved)), path.basename(resolved));
  } catch {
    return resolved;
  }
}

// Со слешем на конце: «…/T-чужая» не должна проходить как «…/T»
const root = real(path.join(os.tmpdir(), "x")).slice(0, -1);
if (!given || !real(given).startsWith(root)) {
  console.error(
    `Отказ: сценарий пишет в базу и запускается только через свою проверку (npm run check:…) на копии ` +
      `во временной папке ОС. DATABASE_PATH: ${given ? given : "не задан (был бы взят data/hotel.db)"}. Ничего не открыто и не записано.`
  );
  process.exit(2);
}
