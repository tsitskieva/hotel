import fs from "node:fs";
import os from "node:os";
import path from "node:path";

/**
 * Защита скриптов презентации: подключается ПЕРВЫМ импортом. Чистые модули (`@/lib/legal` и др.) через контакты отеля
 * тянут `@/lib/db`, а он при импорте открывает базу по пути по умолчанию (`data/hotel.db`). Эти скрипты не должны открывать
 * ни рабочую, ни «обычную локальную» базу, поэтому DATABASE_PATH и MEDIA_DIR принудительно ставятся во временную папку ОС
 * (что бы ни стояло в окружении) и убираются при выходе. Нужная скрипту база (стенд) задаётся им самим явно и передаётся
 * дочерним процессам через их собственное окружение.
 */
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "panorama-presentation-inproc-"));
process.env.DATABASE_PATH = path.join(dir, "data", "hotel.db");
process.env.MEDIA_DIR = path.join(dir, "data", "media");
process.on("exit", () => fs.rmSync(dir, { recursive: true, force: true }));
