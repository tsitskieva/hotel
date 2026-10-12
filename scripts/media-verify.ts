import { verifyBackupDir } from "@/lib/media/restore";
import { formatVerifyReport, verifyMediaState } from "@/lib/media/verify";
import { openMaintenanceDb, parseArgs } from "./mediaMaintenanceCli";

/**
 * Проверка согласованности изображений (C7, M3). Только читает.
 *
 *   npm run media:verify                       # живая база и папка фото: у каждой строки в обороте есть файл
 *   npm run media:verify -- --deep             # то же + хэш каждого файла (читает все файлы)
 *   npm run media:verify -- --backup=ПАПКА     # готовая копия: хэши, база, связи, нет аренды
 */
const { flags, values } = parseArgs(process.argv.slice(2), ["--deep"], ["--backup"]);

async function main() {
  if (values["--backup"]) {
    const check = await verifyBackupDir(values["--backup"]);
    if (check.problems.length === 0) {
      console.log(`Копия цела: ${values["--backup"]}\n  файлов изображений: ${check.manifest?.media.length ?? 0}, создана ${check.manifest?.createdAt}`);
      return;
    }
    console.error(`Копия НЕ прошла проверку:\n${check.problems.map((p) => `  - ${p}`).join("\n")}`);
    process.exitCode = 1;
    return;
  }
  const { db, mediaDir } = openMaintenanceDb();
  try {
    const report = verifyMediaState(db, mediaDir, { deep: flags.has("--deep") });
    console.log(formatVerifyReport(report));
    process.exitCode = report.errors.length > 0 ? 1 : 0;
  } finally {
    db.close();
  }
}
main();
