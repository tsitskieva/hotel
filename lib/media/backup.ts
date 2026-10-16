import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import Database from "better-sqlite3";
import { acquireBackupLease, clearBackupLeases, releaseBackupLease, renewBackupLease } from "@/lib/db/mediaLifecycle";
import { maintenanceSchemaProblem } from "@/lib/db/mediaMaintenance";
import { mediaReferenceKeys } from "@/lib/db/mediaReferences";
import { fileNameOfRow } from "@/lib/media/cleanup";

/**
 * Согласованная резервная копия «база + файлы изображений» (задача C7, M3). База и фото — одна
 * логическая часть данных отеля: копия имеет смысл, только если каждая загрузка, на которую
 * ссылается снимок базы, лежит рядом.
 *
 * Протокол:
 *   1. аренда (media_lease, holder — случайный токен запуска, срок 10 мин, продление раз в минуту
 *      по часам SQLite) берётся ДО снимка и держится до конца: пока она жива, уборка не удаляет
 *      файлы с диска (lib/db/mediaLifecycle.ts, lib/media/cleanup.ts);
 *   2. снимок базы через онлайн-API SQLite (учитывает WAL; простое копирование hotel.db — нет);
 *      из снимка стираются строки аренды, он проверяется (integrity_check, foreign_key_check);
 *   3. список нужных файлов берётся из СНИМКА, а не из живой базы; каждый файл копируется и
 *      сверяется с хэшем из своего имени; нет файла у загрузки в обороте — копия не создаётся;
 *   4. итог: последняя проверка аренды — это её освобождение своим holder'ом, которое удаётся, только
 *      если аренда была жива без разрывов. Потеряна (истекла, перехвачена) в любой момент — операция
 *      прекращается, частичный результат удаляется и успехом не объявляется;
 *   5. папка копии появляется под своим именем только после всех шагов (до этого — `.incomplete-…`).
 *
 * Копия на том же диске, что и рабочая база, — не защита от потери диска: место внешнего хранения
 * выбирает владелец. Модуль не импортирует `@/lib/db`: соединение — параметр, миграций он не запускает.
 */

export const BACKUP_LEASE_TTL_SECONDS = 600;
export const BACKUP_HEARTBEAT_MS = 60_000;
export const BACKUP_FORMAT = 1;
export const BACKUP_MANIFEST = "manifest.json";
export const BACKUP_DB_FILE = "hotel.db";
export const BACKUP_MEDIA_DIR = "media";

export type BackupErrorCode =
  | "busy"
  | "lease_lost"
  | "not_migrated"
  | "out_inside_media"
  | "missing_files"
  | "corrupt_file"
  | "unsafe_path"
  | "snapshot_invalid"
  | "no_space";

export class BackupError extends Error {
  constructor(readonly code: BackupErrorCode, message: string) {
    super(message);
  }
}

export type BackupFileState = "in_use" | "unattached" | "trashed";

export interface BackupManifest {
  format: typeof BACKUP_FORMAT;
  /** Момент создания по часам машины, ISO (справочно) */
  createdAt: string;
  database: { file: string; bytes: number; sha256: string };
  media: { file: string; bytes: number; sha256: string; state: BackupFileState }[];
  /** Строки в корзине, чьих файлов уже не было, — копию это не ломает */
  trashedWithoutFile: string[];
}

export interface BackupHooks {
  /** Точки остановки для проверок: можно ждать, ломать аренду, мешать файлам. В работе не используется */
  onStep?: (step: "lease_acquired" | "snapshot_done" | "file_copied" | "before_final", info?: { index?: number; total?: number; name?: string }) => void | Promise<void>;
}

export interface BackupOptions {
  db: Database.Database;
  mediaDir: string;
  /** Куда класть папки копий; сама папка копии создаётся внутри */
  outDir: string;
  ttlSeconds?: number;
  heartbeatMs?: number;
  hooks?: BackupHooks;
}

export interface BackupResult {
  dir: string;
  dbBytes: number;
  files: number;
  mediaBytes: number;
  trashedWithoutFile: number;
  renewals: number;
  durationMs: number;
}

export const sha256Stream = (file: string): Promise<string> =>
  new Promise((resolve, reject) => {
    const hash = createHash("sha256");
    const stream = fs.createReadStream(file);
    stream.on("data", (chunk) => hash.update(chunk));
    stream.on("error", reject);
    stream.on("end", () => resolve(hash.digest("hex")));
  });

async function fsyncFile(file: string): Promise<void> {
  const handle = await fsp.open(file, "r");
  try {
    await handle.sync();
  } finally {
    await handle.close();
  }
}

const insideOf = (parent: string, child: string) => {
  const rel = path.relative(parent, child);
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
};

const stamp = () => new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");

export async function createBackup(options: BackupOptions): Promise<BackupResult> {
  const { db, hooks } = options;
  const started = Date.now();
  const mediaDir = path.resolve(options.mediaDir);
  const outDir = path.resolve(options.outDir);
  const ttl = options.ttlSeconds ?? BACKUP_LEASE_TTL_SECONDS;
  const heartbeatMs = options.heartbeatMs ?? BACKUP_HEARTBEAT_MS;

  const schemaProblem = maintenanceSchemaProblem(db);
  if (schemaProblem) throw new BackupError("not_migrated", schemaProblem);
  if (insideOf(mediaDir, outDir)) throw new BackupError("out_inside_media", `Папка копий ${outDir} лежит внутри папки фото ${mediaDir}: выберите другое место.`);
  await fsp.mkdir(outDir, { recursive: true });

  const holder = randomUUID();
  const name = `panorama-backup-${stamp()}-${holder.slice(0, 4)}`;
  const finalDir = path.join(outDir, name);
  const staging = path.join(outDir, `.incomplete-${name}-${holder.slice(0, 8)}`);
  if (fs.existsSync(finalDir)) throw new BackupError("busy", `Копия ${finalDir} уже существует: повторите через секунду.`);

  // 1. Аренда — до снимка и до списка файлов
  const lease = acquireBackupLease(db, holder, ttl);
  if (!lease.ok) {
    throw new BackupError("busy", `Копирование уже идёт (аренда до ${lease.error === "busy" ? lease.expiresAt : "?"} UTC). Дождитесь его конца или истечения срока.`);
  }

  let lost = false;
  let renewals = 0;
  let released = false;
  const guard = () => {
    if (lost) throw new BackupError("lease_lost", "Аренда копии потеряна (истекла или перехвачена): копирование прекращено, результат удалён.");
  };
  const heartbeat = setInterval(() => {
    try {
      const renewed = renewBackupLease(db, holder, ttl);
      if (renewed.ok) renewals++;
      else lost = true;
    } catch {
      lost = true;
    }
  }, heartbeatMs);

  try {
    await hooks?.onStep?.("lease_acquired");
    await fsp.mkdir(staging, { recursive: true });
    await fsp.mkdir(path.join(staging, BACKUP_MEDIA_DIR));

    // 2. Снимок базы
    guard();
    const snapshotPath = path.join(staging, BACKUP_DB_FILE);
    await db.backup(snapshotPath, {
      // Между шагами копирования проверяется аренда; число — сколько страниц копировать за шаг
      progress: () => {
        guard();
        return 100;
      },
    });
    guard();

    const files = new Map<string, { state: BackupFileState; bytes: number | null }>();
    const snap = new Database(snapshotPath);
    try {
      clearBackupLeases(snap);
      snap.pragma("wal_checkpoint(TRUNCATE)");
      snap.pragma("journal_mode = DELETE");
      const integrity = snap.pragma("integrity_check", { simple: true });
      const fk = snap.pragma("foreign_key_check") as unknown[];
      if (integrity !== "ok" || fk.length > 0) {
        throw new BackupError("snapshot_invalid", `Снимок базы не прошёл проверку (integrity_check: ${String(integrity)}, нарушений внешних ключей: ${fk.length}).`);
      }
      const rows = snap.prepare("SELECT id, path, bytes, trashed_at FROM media WHERE source = 'uploaded' ORDER BY id").all() as {
        id: number;
        path: string;
        bytes: number | null;
        trashed_at: string | null;
      }[];
      for (const row of rows) {
        const file = fileNameOfRow(row.path);
        if (!file) throw new BackupError("unsafe_path", `Нестандартный путь загрузки в базе (строка ${row.id}): ${row.path}. Исправьте вручную.`);
        const state: BackupFileState = row.trashed_at !== null ? "trashed" : mediaReferenceKeys(snap, row.id, { skipMissingTables: true }).length > 0 ? "in_use" : "unattached";
        files.set(file, { state, bytes: row.bytes });
      }
    } finally {
      snap.close();
    }
    for (const leftover of [`${snapshotPath}-wal`, `${snapshotPath}-shm`]) await fsp.rm(leftover, { force: true });
    await hooks?.onStep?.("snapshot_done");
    guard();

    // 3. Нужные файлы — из снимка. Нет файла у загрузки в обороте — копии не будет
    const missing: string[] = [];
    const trashedWithoutFile: string[] = [];
    const present: [string, { state: BackupFileState; bytes: number | null }][] = [];
    for (const [file, info] of [...files].sort(([a], [b]) => a.localeCompare(b))) {
      if (fs.existsSync(path.join(mediaDir, file))) present.push([file, info]);
      else if (info.state === "trashed") trashedWithoutFile.push(file);
      else missing.push(file);
    }
    if (missing.length > 0) {
      throw new BackupError(
        "missing_files",
        `Копия не создана: у ${missing.length} загрузок нет файла в ${mediaDir}:\n  ${missing.slice(0, 20).join("\n  ")}${missing.length > 20 ? "\n  …" : ""}\nСначала разберитесь с базой и папкой фото (npm run media:verify).`
      );
    }

    const dbBytes = (await fsp.stat(snapshotPath)).size;
    const needed = present.reduce((n, [file]) => n + fs.statSync(path.join(mediaDir, file)).size, dbBytes);
    try {
      const fsStat = await fsp.statfs(outDir);
      if (fsStat.bavail * fsStat.bsize < needed * 1.05 + 1024 * 1024) {
        throw new BackupError("no_space", `Не хватает места в ${outDir}: нужно около ${Math.ceil(needed / 1024 / 1024)} МБ.`);
      }
    } catch (error) {
      if (error instanceof BackupError) throw error;
      // statfs есть не везде: проверка места тогда пропускается
    }

    const manifestMedia: BackupManifest["media"] = [];
    let mediaBytes = 0;
    for (let index = 0; index < present.length; index++) {
      guard();
      const [file, info] = present[index]!;
      const source = path.join(mediaDir, file);
      const target = path.join(staging, BACKUP_MEDIA_DIR, file);
      await fsp.copyFile(source, target, fs.constants.COPYFILE_EXCL);
      const sha = await sha256Stream(target);
      const bytes = (await fsp.stat(target)).size;
      if (sha !== file.slice(0, 64) || (info.bytes !== null && bytes !== info.bytes)) {
        throw new BackupError("corrupt_file", `Файл ${file} в папке фото повреждён (содержимое не совпало с хэшем в имени или размером в базе): копия не создана.`);
      }
      await fsyncFile(target);
      manifestMedia.push({ file, bytes, sha256: sha, state: info.state });
      mediaBytes += bytes;
      await hooks?.onStep?.("file_copied", { index, total: present.length, name: file });
    }
    guard();

    const manifest: BackupManifest = {
      format: BACKUP_FORMAT,
      createdAt: new Date().toISOString(),
      database: { file: BACKUP_DB_FILE, bytes: dbBytes, sha256: await sha256Stream(snapshotPath) },
      media: manifestMedia,
      trashedWithoutFile,
    };
    await fsp.writeFile(path.join(staging, BACKUP_MANIFEST), JSON.stringify(manifest, null, 2) + "\n");
    await fsp.writeFile(
      path.join(staging, "RESTORE.txt"),
      "Резервная копия сайта: база (hotel.db) и файлы изображений (media/) — одно целое.\n" +
        "Проверка:    npm run media:restore -- --from=<эта папка> --verify-only\n" +
        "Восстановление в НОВОЕ место: npm run media:restore -- --from=<эта папка> --db=<новый файл базы> --media=<новая папка фото>\n" +
        "Подробно: deploy/MEDIA-BACKUP.md\n"
    );
    await fsyncFile(path.join(staging, BACKUP_MANIFEST));
    await fsyncFile(snapshotPath);

    // 4. Итог: аренда жива без разрывов ⇔ освобождение своим holder'ом удаётся
    await hooks?.onStep?.("before_final");
    guard();
    clearInterval(heartbeat);
    const outcome = releaseBackupLease(db, holder);
    if (outcome === "released") released = true;
    if (outcome !== "released") {
      released = outcome === "expired";
      throw new BackupError("lease_lost", "Аренда копии истекла до завершения: результат не может считаться согласованным и удалён.");
    }

    // 5. Копия появляется под своим именем только теперь
    await fsp.rename(staging, finalDir);
    return { dir: finalDir, dbBytes, files: manifestMedia.length, mediaBytes, trashedWithoutFile: trashedWithoutFile.length, renewals, durationMs: Date.now() - started };
  } catch (error) {
    await fsp.rm(staging, { recursive: true, force: true }).catch(() => undefined);
    throw error;
  } finally {
    clearInterval(heartbeat);
    // Снять можно только свою аренду; чужая (перехваченная) остаётся нетронутой
    if (!released) {
      try {
        releaseBackupLease(db, holder);
      } catch {
        // база недоступна — аренда истечёт сама
      }
    }
  }
}
