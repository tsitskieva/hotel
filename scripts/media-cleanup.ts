import { formatCleanupReport, runMediaCleanup } from "@/lib/media/cleanup";
import { openMaintenanceDb, parseArgs } from "./mediaMaintenanceCli";

/**
 * Уборка загруженных изображений (C7, M3).
 *
 *   npm run media:cleanup               # отчёт без изменений (dry-run): что было бы сделано
 *   npm run media:cleanup -- --apply    # выполнить
 *
 * Правила — в шапке lib/media/cleanup.ts: пауза 24 ч перед корзиной; используемые и демо не
 * удаляются; файлы с диска не удаляются, пока идёт резервное копирование; активные временные
 * файлы других процессов не трогаются. Безопасно запускать рядом с работающим сайтом и повторно.
 * Расписания нет: запуск вручную.
 */
const { flags } = parseArgs(process.argv.slice(2), ["--apply"], []);
const { db, mediaDir } = openMaintenanceDb();
try {
  const report = runMediaCleanup(db, mediaDir, { apply: flags.has("--apply") });
  console.log(formatCleanupReport(report));
  process.exitCode = report.errors.length > 0 ? 1 : 0;
} finally {
  db.close();
}
