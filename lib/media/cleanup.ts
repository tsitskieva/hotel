import fs from "node:fs";
import path from "node:path";
import type Database from "better-sqlite3";
import {
  deleteTrashedMedia,
  hasLiveBackupLease,
  listTrashedMedia,
  markUnusedUploads,
  MEDIA_ORPHAN_GRACE_SECONDS,
  trashUnusedUploads,
} from "@/lib/db/mediaLifecycle";
import { deleteOrphanMediaFile, hasMediaRowForFile } from "@/lib/db/mediaMaintenance";
import { unreferencedMediaSql } from "@/lib/db/mediaReferences";
import { MEDIA_FILE_NAME, MEDIA_URL_PREFIX } from "@/lib/media/limits";

/**
 * Уборка загруженных изображений (задача C7, M3). Один код для отчёта без изменений (dry-run) и для
 * исполнения: отчёт строится теми же условиями, что и удаление, поэтому не расходится с ним.
 *
 *   1. пометка: загрузка, которую никто не использует, получает orphaned_at (M1)
 *   2. корзина: помеченная дольше 24 ч и по-прежнему неиспользуемая → trashed_at (M1)
 *   3. физическое удаление: строка из корзины и её файл — под одной блокировкой записи базы,
 *      с повторной проверкой связей, корзины и живой аренды копии (M1)
 *   4. файлы без строки в MEDIA_DIR — сироты после сбоя процесса: под той же блокировкой, где
 *      загрузка кладёт файл и пишет строку, поэтому «файл без строки» здесь — не чужая загрузка
 *      на полпути (lib/db/mediaMaintenance.ts); возраст файла — только запас, не доказательство
 *   5. брошенные временные файлы .tmp/*.part: только если процесс-владелец (pid в имени) не
 *      существует и файл старше часа. Живой процесс с файлом — активная операция, даже долгая
 *
 * Демо-изображения (static_demo) и используемые загрузки не удаляются ни на одном шаге. Живая
 * аренда копии запрещает удаление файлов с диска (шаги 3 и 4); пометка и корзина — только база,
 * копии не мешают. Повторный запуск безопасен на любом месте обрыва: файл удаляется до строки в той
 * же транзакции (нет файла у строки в обороте), а удаление несуществующего файла — не ошибка.
 *
 * Модуль не импортирует `@/lib/db`: соединение и папка — параметры.
 */

/** Запас по возрасту: файл без строки и .part моложе этого срока не трогаем даже при доказанной «сироте» */
export const MEDIA_SAFETY_MARGIN_SECONDS = 60 * 60;

export interface CleanupOptions {
  /** false — только отчёт, ничего не меняется */
  apply: boolean;
  /** «Сейчас» для проверок, UTC 'ГГГГ-ММ-ДД ЧЧ:ММ:СС'; по умолчанию — часы SQLite */
  now?: string;
  graceSeconds?: number;
  orphanFileMinAgeSeconds?: number;
  tmpMinAgeSeconds?: number;
  deps?: {
    removeFile?: (filePath: string) => void;
    isPidAlive?: (pid: number) => boolean;
    nowMs?: () => number;
    /** Точка остановки для проверок гонок: вызывается перед просмотром папки с файлами. В работе не используется */
    onPhase?: (phase: "files_scan") => void;
  };
}

export interface CleanupRow {
  id: number;
  path: string;
}

export interface CleanupReport {
  apply: boolean;
  leaseLive: boolean;
  graceSeconds: number;
  /** Неиспользуемые загрузки, которым ставится пометка */
  toMark: CleanupRow[];
  /** Выводятся из оборота (пауза прошла) */
  toTrash: CleanupRow[];
  /** Строка и файл удаляются (корзина), id */
  toDelete: CleanupRow[];
  /** Не удалены с причиной: backup_lease, referenced, path_unsafe, error:… */
  deleteSkipped: (CleanupRow & { reason: string })[];
  /** Файлы без строки */
  orphanFilesDelete: string[];
  orphanFilesKept: { name: string; reason: string }[];
  /** Временные .part */
  tmpDelete: string[];
  tmpKept: { name: string; reason: string }[];
  /** Посторонние имена в MEDIA_DIR: не трогаются */
  unknownEntries: string[];
  /** Что сделано (apply) — число; в dry-run 0 */
  done: { marked: number; clearedMarks: number; trashed: number; deleted: number; orphanFilesDeleted: number; tmpDeleted: number };
  errors: string[];
}

function emptyReport(apply: boolean, leaseLive: boolean, graceSeconds: number): CleanupReport {
  return {
    apply,
    leaseLive,
    graceSeconds,
    toMark: [],
    toTrash: [],
    toDelete: [],
    deleteSkipped: [],
    orphanFilesDelete: [],
    orphanFilesKept: [],
    tmpDelete: [],
    tmpKept: [],
    unknownEntries: [],
    done: { marked: 0, clearedMarks: 0, trashed: 0, deleted: 0, orphanFilesDeleted: 0, tmpDeleted: 0 },
    errors: [],
  };
}

const TMP_PART = /^(\d+)-[0-9a-f-]{36}\.part$/;

export function isPidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // ESRCH — процесса нет; EPERM — есть, но чужой: считается живым
    return (error as NodeJS.ErrnoException).code !== "ESRCH";
  }
}

/** Файл, на который указывает строка: только имя по шаблону и точно `/media/<имя>`; иначе null */
export function fileNameOfRow(rowPath: string): string | null {
  if (!rowPath.startsWith(MEDIA_URL_PREFIX)) return null;
  const name = rowPath.slice(MEDIA_URL_PREFIX.length);
  return MEDIA_FILE_NAME.test(name) ? name : null;
}

export function runMediaCleanup(db: Database.Database, mediaDir: string, options: CleanupOptions): CleanupReport {
  const grace = options.graceSeconds ?? MEDIA_ORPHAN_GRACE_SECONDS;
  const orphanMinAge = options.orphanFileMinAgeSeconds ?? MEDIA_SAFETY_MARGIN_SECONDS;
  const tmpMinAge = options.tmpMinAgeSeconds ?? MEDIA_SAFETY_MARGIN_SECONDS;
  const clock = options.now === undefined ? undefined : { now: options.now };
  const nowMs = options.deps?.nowMs ?? (() => Date.now());
  const pidAlive = options.deps?.isPidAlive ?? isPidAlive;
  const removeFile =
    options.deps?.removeFile ??
    ((filePath: string) => {
      fs.rmSync(filePath, { force: true });
    });
  const apply = options.apply;
  const report = emptyReport(apply, hasLiveBackupLease(db, clock), grace);
  const now = options.now ?? (db.prepare("SELECT datetime('now') AS now").get() as { now: string }).now;
  const cutoff = (db.prepare("SELECT datetime(?, ?) AS at").get(now, `-${grace} seconds`) as { at: string }).at;

  // ── 1–2. Что пометить и что вывести из оборота (то же условие, что у M1) ──
  const unused = unreferencedMediaSql("media.id");
  report.toMark = db
    .prepare(`SELECT id, path FROM media WHERE source = 'uploaded' AND trashed_at IS NULL AND orphaned_at IS NULL AND ${unused} ORDER BY id`)
    .all() as CleanupRow[];
  report.toTrash = db
    .prepare(
      `SELECT id, path FROM media WHERE source = 'uploaded' AND trashed_at IS NULL AND orphaned_at IS NOT NULL AND orphaned_at <= ? AND ${unused} ORDER BY id`
    )
    .all(cutoff) as CleanupRow[];

  if (apply) {
    const marks = markUnusedUploads(db, clock);
    report.done.marked = marks.marked;
    report.done.clearedMarks = marks.cleared;
    report.done.trashed = trashUnusedUploads(db, { ...clock, graceSeconds: grace }).length;
  }

  // ── 3. Физическое удаление строк из корзины ──
  // Кандидаты: уже в корзине + те, что выводятся из оборота в этом запуске
  const candidates = new Map<number, CleanupRow>();
  for (const row of listTrashedMedia(db)) candidates.set(row.id, row);
  if (!apply) for (const row of report.toTrash) candidates.set(row.id, row);

  for (const row of [...candidates.values()].sort((a, b) => a.id - b.id)) {
    const name = fileNameOfRow(row.path);
    if (!name) {
      report.deleteSkipped.push({ ...row, reason: "path_unsafe" });
      continue;
    }
    if (report.leaseLive) {
      report.deleteSkipped.push({ ...row, reason: "backup_lease" });
      continue;
    }
    if (!apply) {
      // Для отчёта: строка из корзины, которой уже коснулись связи, удалена не будет
      const referenced = db.prepare(`SELECT 1 FROM media WHERE id = ? AND NOT (${unused})`).get(row.id) !== undefined;
      if (referenced) report.deleteSkipped.push({ ...row, reason: "referenced" });
      else report.toDelete.push(row);
      continue;
    }
    try {
      const result = deleteTrashedMedia(db, row.id, () => removeFile(path.join(mediaDir, name)), clock);
      if (result === "deleted") {
        report.toDelete.push(row);
        report.done.deleted++;
      } else {
        report.deleteSkipped.push({ ...row, reason: result });
      }
    } catch (error) {
      // Файл не удалён — строка осталась в корзине, повтор подберёт её
      const message = error instanceof Error ? error.message : String(error);
      report.deleteSkipped.push({ ...row, reason: `error: ${message}` });
      report.errors.push(`${row.path}: ${message}`);
    }
  }

  // ── 4–5. Каталог файлов ──
  options.deps?.onPhase?.("files_scan");
  let entries: fs.Dirent[] = [];
  try {
    entries = fs.readdirSync(mediaDir, { withFileTypes: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    if (entry.name === ".tmp") continue;
    if (!entry.isFile() || !MEDIA_FILE_NAME.test(entry.name)) {
      report.unknownEntries.push(entry.name);
      continue;
    }
    if (hasMediaRowForFile(db, entry.name)) continue;
    const ageSeconds = (nowMs() - fs.statSync(path.join(mediaDir, entry.name)).mtimeMs) / 1000;
    if (ageSeconds < orphanMinAge) {
      report.orphanFilesKept.push({ name: entry.name, reason: "моложе запаса по возрасту" });
      continue;
    }
    if (report.leaseLive) {
      report.orphanFilesKept.push({ name: entry.name, reason: "идёт резервное копирование (аренда)" });
      continue;
    }
    if (!apply) {
      report.orphanFilesDelete.push(entry.name);
      continue;
    }
    try {
      const result = deleteOrphanMediaFile(db, entry.name, (name) => removeFile(path.join(mediaDir, name)), clock);
      if (result === "deleted") {
        report.orphanFilesDelete.push(entry.name);
        report.done.orphanFilesDeleted++;
      } else {
        report.orphanFilesKept.push({ name: entry.name, reason: result === "has_row" ? "строка появилась" : "идёт резервное копирование (аренда)" });
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      report.orphanFilesKept.push({ name: entry.name, reason: `ошибка: ${message}` });
      report.errors.push(`${entry.name}: ${message}`);
    }
  }

  const tmpDir = path.join(mediaDir, ".tmp");
  let tmpEntries: fs.Dirent[] = [];
  try {
    tmpEntries = fs.readdirSync(tmpDir, { withFileTypes: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  for (const entry of tmpEntries.sort((a, b) => a.name.localeCompare(b.name))) {
    const match = TMP_PART.exec(entry.name);
    if (!entry.isFile() || !match) {
      report.tmpKept.push({ name: entry.name, reason: "имя не похоже на временный файл загрузки" });
      continue;
    }
    const pid = Number(match[1]);
    if (pidAlive(pid)) {
      report.tmpKept.push({ name: entry.name, reason: `процесс ${pid} жив — файл может быть в работе` });
      continue;
    }
    let ageSeconds = 0;
    try {
      ageSeconds = (nowMs() - fs.statSync(path.join(tmpDir, entry.name)).mtimeMs) / 1000;
    } catch {
      continue; // исчез между чтением каталога и проверкой
    }
    if (ageSeconds < tmpMinAge) {
      report.tmpKept.push({ name: entry.name, reason: "моложе запаса по возрасту" });
      continue;
    }
    if (!apply) {
      report.tmpDelete.push(entry.name);
      continue;
    }
    try {
      fs.rmSync(path.join(tmpDir, entry.name), { force: true });
      report.tmpDelete.push(entry.name);
      report.done.tmpDeleted++;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      report.tmpKept.push({ name: entry.name, reason: `ошибка: ${message}` });
      report.errors.push(`.tmp/${entry.name}: ${message}`);
    }
  }
  return report;
}

const REASONS: Record<string, string> = {
  backup_lease: "идёт резервное копирование — файлы с диска пока не удаляются",
  referenced: "на изображение снова есть ссылка",
  path_unsafe: "нестандартный путь — вручную",
  not_trashed: "уже не в корзине",
  missing: "строки уже нет",
};

/** Читаемый отчёт для человека */
export function formatCleanupReport(r: CleanupReport): string {
  const lines: string[] = [];
  const verb = r.apply ? "" : "будет ";
  lines.push(r.apply ? "УБОРКА ВЫПОЛНЕНА" : "ОТЧЁТ БЕЗ ИЗМЕНЕНИЙ (dry-run): ничего не удалено и не записано. Чтобы выполнить — добавьте --apply.");
  if (r.leaseLive) lines.push("! Идёт резервное копирование (аренда жива): файлы с диска не удаляются, пометка и корзина работают.");
  lines.push("");
  lines.push(`Пометка «не используется»:      ${verb}${r.apply ? r.done.marked : r.toMark.length} шт.${r.apply && r.done.clearedMarks ? ` (снято пометок: ${r.done.clearedMarks})` : ""}`);
  lines.push(`В корзину (пауза ${Math.round(r.graceSeconds / 3600)} ч):  ${verb}${r.apply ? r.done.trashed : r.toTrash.length} шт.`);
  lines.push(`Удаление строки и файла:        ${verb}${r.apply ? r.done.deleted : r.toDelete.length} шт.`);
  for (const row of r.toDelete) lines.push(`    − ${row.path}`);
  for (const skip of r.deleteSkipped) {
    const code = skip.reason.startsWith("error") ? skip.reason : (REASONS[skip.reason] ?? skip.reason);
    lines.push(`    не удалено: ${skip.path} — ${code}`);
  }
  lines.push(`Файлы без строки:               ${verb}${r.apply ? r.done.orphanFilesDeleted : r.orphanFilesDelete.length} шт.`);
  for (const name of r.orphanFilesDelete) lines.push(`    − ${name}`);
  for (const kept of r.orphanFilesKept) lines.push(`    оставлен: ${kept.name} — ${kept.reason}`);
  lines.push(`Брошенные временные файлы:      ${verb}${r.apply ? r.done.tmpDeleted : r.tmpDelete.length} шт.`);
  for (const name of r.tmpDelete) lines.push(`    − .tmp/${name}`);
  for (const kept of r.tmpKept) lines.push(`    оставлен: .tmp/${kept.name} — ${kept.reason}`);
  if (r.unknownEntries.length > 0) lines.push(`Посторонние файлы в папке фото (не трогаются): ${r.unknownEntries.join(", ")}`);
  if (r.errors.length > 0) {
    lines.push("");
    lines.push(`ОШИБКИ (${r.errors.length}): строки остаются в корзине, повторный запуск продолжит.`);
    for (const e of r.errors) lines.push(`  ! ${e}`);
  }
  return lines.join("\n");
}
