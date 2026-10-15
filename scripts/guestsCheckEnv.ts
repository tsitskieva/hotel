import fs from "node:fs";
import os from "node:os";
import path from "node:path";

/**
 * Защита `npm run check:guests`: подключается ПЕРВЫМ импортом, до всего, что тянет `@/lib/db` (его открывает
 * даже чистый `@/lib/legal` через контакты отеля). Без неё импорт открыл бы базу по пути по умолчанию
 * `data/hotel.db` — а проверка не должна открывать ни рабочую, ни «обычную локальную» базу.
 *
 * Основной процесс и исполнители гонок: DATABASE_PATH и MEDIA_DIR принудительно ставятся во временную папку ОС (что бы ни
 * стояло в окружении) и убираются при выходе. Исключение — исполнитель `open`: он и существует затем, чтобы открыть переданную
 * проверкой временную базу (`--db=`).
 */
const task = process.argv.find((a) => a.startsWith("--worker="))?.slice("--worker=".length);
const given = process.argv.find((a) => a.startsWith("--db="))?.slice("--db=".length);

// Только исполнитель «open» открывает переданную базу через `@/lib/db` (полная инициализация — как при первом запросе);
// остальные исполнители работают с переданной базой напрямую (better-sqlite3), а импорт `@/lib/db` у них уходит во
// временную базу, чтобы не прогнать инициализацию поверх проверяемой
if (task === "open" && given) {
  process.env.DATABASE_PATH = given;
} else {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "panorama-guests-inproc-"));
  process.env.DATABASE_PATH = path.join(dir, "data", "hotel.db");
  process.env.MEDIA_DIR = path.join(dir, "data", "media");
  process.on("exit", () => fs.rmSync(dir, { recursive: true, force: true }));
}
