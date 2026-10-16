import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type Database from "better-sqlite3";
import { mediaReferenceKeys } from "@/lib/db/mediaReferences";
import { MEDIA_FILE_NAME } from "@/lib/media/limits";
import { fileNameOfRow } from "@/lib/media/cleanup";

/**
 * Согласованность строк media и файлов в папке (задача C7, M3). Один и тот же разбор для живой
 * базы (`npm run media:verify`), готовой копии и восстановленной базы. Только читает.
 *
 * Ошибка (errors) — то, что ломает сайт или делает копию непригодной: строка в обороте без файла,
 * файл не совпал с размером или (глубокая проверка) с хэшем в своём имени, нестандартный путь
 * загрузки. Предупреждение (warnings) — то, что чинит уборка: файл без строки, строка в корзине
 * без файла, аренда копии в базе.
 */

export interface VerifyReport {
  uploadedRows: number;
  inUse: number;
  unattached: number;
  trashed: number;
  filesOnDisk: number;
  errors: string[];
  warnings: string[];
}

const sha256File = (file: string) => createHash("sha256").update(fs.readFileSync(file)).digest("hex");

export function verifyMediaState(db: Database.Database, mediaDir: string, options: { deep?: boolean } = {}): VerifyReport {
  const report: VerifyReport = { uploadedRows: 0, inUse: 0, unattached: 0, trashed: 0, filesOnDisk: 0, errors: [], warnings: [] };
  const rows = db
    .prepare("SELECT id, path, bytes, trashed_at FROM media WHERE source = 'uploaded' ORDER BY id")
    .all() as { id: number; path: string; bytes: number | null; trashed_at: string | null }[];
  const known = new Set<string>();
  report.uploadedRows = rows.length;

  for (const row of rows) {
    const name = fileNameOfRow(row.path);
    if (!name) {
      report.errors.push(`строка ${row.id}: нестандартный путь ${row.path}`);
      continue;
    }
    known.add(name);
    const trashed = row.trashed_at !== null;
    const used = mediaReferenceKeys(db, row.id, { skipMissingTables: true }).length > 0;
    if (trashed) report.trashed++;
    else if (used) report.inUse++;
    else report.unattached++;

    const file = path.join(mediaDir, name);
    if (!fs.existsSync(file)) {
      if (trashed) report.warnings.push(`в корзине без файла: ${row.path} (уборка допишет)`);
      else report.errors.push(`нет файла для строки ${row.id}${used ? " (используется)" : ""}: ${row.path}`);
      continue;
    }
    if (used && trashed) report.errors.push(`строка ${row.id} в корзине, но на неё есть ссылка: ${row.path}`);
    if (row.bytes !== null && fs.statSync(file).size !== row.bytes) {
      report.errors.push(`размер файла ${name} не совпал со строкой ${row.id}`);
      continue;
    }
    if (options.deep && sha256File(file) !== name.slice(0, 64)) report.errors.push(`содержимое ${name} не совпало с хэшем в имени`);
  }

  let entries: fs.Dirent[] = [];
  try {
    entries = fs.readdirSync(mediaDir, { withFileTypes: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  for (const entry of entries) {
    if (entry.isFile() && MEDIA_FILE_NAME.test(entry.name)) {
      report.filesOnDisk++;
      if (!known.has(entry.name)) {
        const staticRow = db.prepare("SELECT 1 FROM media WHERE path = ? LIMIT 1").get(`/media/${entry.name}`);
        if (!staticRow) report.warnings.push(`файл без строки: ${entry.name} (уберёт уборка)`);
      }
    }
  }
  const leases = (db.prepare("SELECT COUNT(*) AS n FROM media_lease").get() as { n: number }).n;
  if (leases > 0) report.warnings.push(`в базе есть строка аренды копии (${leases}): допустима, только если копирование идёт сейчас`);
  return report;
}

export function formatVerifyReport(r: VerifyReport): string {
  const lines = [
    `Загрузок в базе: ${r.uploadedRows} (используются ${r.inUse}, ждут привязки ${r.unattached}, в корзине ${r.trashed}); файлов в папке: ${r.filesOnDisk}`,
  ];
  for (const w of r.warnings) lines.push(`  предупреждение: ${w}`);
  for (const e of r.errors) lines.push(`  ОШИБКА: ${e}`);
  lines.push(r.errors.length === 0 ? "Согласовано: у каждой строки в обороте есть файл." : `Найдено ошибок: ${r.errors.length}`);
  return lines.join("\n");
}
