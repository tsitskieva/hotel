import fs from "node:fs";
import os from "node:os";
import path from "node:path";

/**
 * Защита `npm run check:restaurant`: подключается ПЕРВЫМ импортом, до всего, что тянет `@/lib/db`. Без неё импорт открыл бы
 * базу по пути по умолчанию `data/hotel.db` — а проверка не должна открывать ни рабочую, ни «обычную локальную» базу.
 *
 * Основной процесс и исполнители гонок: DATABASE_PATH и MEDIA_DIR принудительно ставятся во временную папку ОС (что бы ни
 * стояло в окружении) и убираются при выходе. Исключение — исполнитель `open`: он и существует затем, чтобы открыть переданную
 * проверкой временную базу (`--db=`) полной инициализацией сайта.
 */
const task = process.argv.find((a) => a.startsWith("--worker="))?.slice("--worker=".length);
const given = process.argv.find((a) => a.startsWith("--db="))?.slice("--db=".length);

if (task === "open" && given) {
  process.env.DATABASE_PATH = given;
} else {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "panorama-restaurant-inproc-"));
  process.env.DATABASE_PATH = path.join(dir, "data", "hotel.db");
  process.env.MEDIA_DIR = path.join(dir, "data", "media");
  process.on("exit", () => fs.rmSync(dir, { recursive: true, force: true }));
}
