import { restoreBackup, RestoreError, verifyBackupDir } from "@/lib/media/restore";
import { fail, parseArgs } from "./mediaMaintenanceCli";

/**
 * Восстановление из резервной копии (C7, M3) в НОВОЕ место — ничего не перезаписывает.
 *
 *   npm run media:restore -- --from=ПАПКА_КОПИИ --verify-only
 *   npm run media:restore -- --from=ПАПКА_КОПИИ --db=/новый/путь/hotel.db --media=/новый/путь/media
 *
 * Пути базы и фото задаются явно (DATABASE_PATH и MEDIA_DIR не используются). Если цель существует
 * (файл базы, непустая папка фото) — отказ. Замена рабочей базы — вручную, с остановленной службой:
 * deploy/MEDIA-BACKUP.md.
 */
const { flags, values } = parseArgs(process.argv.slice(2), ["--verify-only"], ["--from", "--db", "--media"]);
const from = values["--from"] ?? fail("Нужен --from=ПАПКА_КОПИИ");

async function main() {
  if (flags.has("--verify-only")) {
    const check = await verifyBackupDir(from);
    if (check.problems.length === 0) {
      console.log(`Копия цела: ${from} (файлов изображений: ${check.manifest?.media.length ?? 0})`);
      return;
    }
    console.error(`Копия НЕ прошла проверку:\n${check.problems.map((p) => `  - ${p}`).join("\n")}`);
    process.exitCode = 1;
    return;
  }
  const db = values["--db"] ?? fail("Нужен --db=/новый/путь/hotel.db (или --verify-only)");
  const media = values["--media"] ?? fail("Нужен --media=/новый/путь/media");
  try {
    const result = await restoreBackup({ backupDir: from, dbTarget: db, mediaTarget: media });
    console.log(`Восстановлено: база ${result.db}; фото ${result.media} (${result.files} файлов). Хэши, целостность и связи проверены.`);
  } catch (error) {
    if (error instanceof RestoreError) {
      console.error(`Не восстановлено:\n${error.message}`);
      process.exitCode = 1;
    } else {
      throw error;
    }
  }
}
main();
