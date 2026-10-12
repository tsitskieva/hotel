import path from "node:path";
import { DB_PATH } from "@/lib/db/path";
import { BackupError, createBackup } from "@/lib/media/backup";
import { openMaintenanceDb, parseArgs } from "./mediaMaintenanceCli";

/**
 * Согласованная резервная копия базы и файлов изображений (C7, M3).
 *
 *   npm run media:backup                          # в папку backups рядом с файлом базы
 *   npm run media:backup -- --out=/путь/к/папке   # в указанную папку (внутри — папка panorama-backup-ГГГГММДДTЧЧММССZ)
 *
 * Протокол — в шапке lib/media/backup.ts: аренда 10 мин с продлением раз в минуту, снимок базы с
 * учётом WAL, файлы из снимка с проверкой хэша; потеря аренды или нехватка файла — ошибка и копия
 * не создаётся. Безопасно рядом с работающим сайтом. Расписания нет: запуск вручную.
 *
 * ВАЖНО: копия на том же диске, что и рабочая база, не защищает от потери диска или сервера.
 * Куда и как часто её переносить за пределы сервера, решает владелец.
 */
const { values } = parseArgs(process.argv.slice(2), [], ["--out"]);
const { db } = openMaintenanceDb();

async function main() {
  const outDir = path.resolve(values["--out"] ?? path.join(path.dirname(path.resolve(DB_PATH)), "backups"));
  const mediaDir = (await import("@/lib/media/mediaDir")).getMediaDir();
  try {
    const result = await createBackup({ db, mediaDir, outDir });
    console.log(
      `Копия создана: ${result.dir}\n` +
        `  база: ${(result.dbBytes / 1024).toFixed(0)} КБ; файлов изображений: ${result.files} (${(result.mediaBytes / 1024 / 1024).toFixed(1)} МБ); ` +
        `продлений аренды: ${result.renewals}; ${(result.durationMs / 1000).toFixed(1)} с\n` +
        `Проверка: npm run media:verify -- --backup="${result.dir}"\n\n` +
        `Это ЛОКАЛЬНАЯ копия: на другом диске или машине её пока нет — перенесите папку за пределы сервера.`
    );
  } catch (error) {
    if (error instanceof BackupError) {
      console.error(`Копия НЕ создана [${error.code}]: ${error.message}`);
      process.exitCode = 1;
    } else {
      throw error;
    }
  } finally {
    db.close();
  }
}
main();
