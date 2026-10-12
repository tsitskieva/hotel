import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import Database from "better-sqlite3";
import { maintenanceSchemaProblem } from "@/lib/db/mediaMaintenance";
import { fileNameOfRow } from "@/lib/media/cleanup";
import { BACKUP_DB_FILE, BACKUP_FORMAT, BACKUP_MANIFEST, BACKUP_MEDIA_DIR, sha256Stream, type BackupManifest } from "@/lib/media/backup";
import { MEDIA_FILE_NAME } from "@/lib/media/limits";
import { verifyMediaState } from "@/lib/media/verify";

/**
 * Проверка готовой копии и восстановление из неё (задача C7, M3). Восстановление НИКОГДА не пишет
 * поверх существующего: цель — новый файл базы и новая (или пустая) папка фото, оба пути задаются
 * явно (из DATABASE_PATH / MEDIA_DIR они не берутся). Замену рабочей базы человек делает сам, с
 * остановленной службой и перенесённой в сторону старой базой и папкой — см. deploy/MEDIA-BACKUP.md.
 *
 * Порядок: копия проверяется целиком (хэши базы и всех файлов, целостность базы, связи, отсутствие
 * аренды) → копируется в промежуточные `<цель>.restoring` → проверяется уже скопированное → переименование
 * на место (папка фото, затем база). Любой сбой убирает то, что успели создать.
 */

export class RestoreError extends Error {
  constructor(readonly problems: string[]) {
    super(problems.join("\n"));
  }
}

export interface BackupCheck {
  manifest: BackupManifest | null;
  problems: string[];
}

export async function verifyBackupDir(dir: string): Promise<BackupCheck> {
  const problems: string[] = [];
  const root = path.resolve(dir);
  let manifest: BackupManifest;
  try {
    manifest = JSON.parse(await fsp.readFile(path.join(root, BACKUP_MANIFEST), "utf8")) as BackupManifest;
  } catch {
    return { manifest: null, problems: [`нет читаемого ${BACKUP_MANIFEST} в ${root} — это не папка резервной копии или копия не завершена`] };
  }
  if (manifest.format !== BACKUP_FORMAT) return { manifest, problems: [`неизвестный формат копии: ${String(manifest.format)}`] };

  const dbFile = path.join(root, BACKUP_DB_FILE);
  if (!fs.existsSync(dbFile)) return { manifest, problems: ["в копии нет файла базы"] };
  if ((await fsp.stat(dbFile)).size !== manifest.database.bytes || (await sha256Stream(dbFile)) !== manifest.database.sha256) {
    problems.push("файл базы не совпал с манифестом (размер или хэш)");
  }

  const listed = new Set<string>();
  for (const item of manifest.media) {
    if (!MEDIA_FILE_NAME.test(item.file)) {
      problems.push(`в манифесте недопустимое имя файла: ${item.file}`);
      continue;
    }
    listed.add(item.file);
    const file = path.join(root, BACKUP_MEDIA_DIR, item.file);
    if (!fs.existsSync(file)) {
      problems.push(`нет файла копии: ${item.file}`);
      continue;
    }
    const sha = await sha256Stream(file);
    if (sha !== item.sha256 || sha !== item.file.slice(0, 64) || (await fsp.stat(file)).size !== item.bytes) {
      problems.push(`файл копии повреждён: ${item.file}`);
    }
  }
  try {
    for (const entry of await fsp.readdir(path.join(root, BACKUP_MEDIA_DIR))) {
      if (!listed.has(entry)) problems.push(`лишний файл в копии, которого нет в манифесте: ${entry}`);
    }
  } catch {
    problems.push("нет папки media в копии");
  }

  let snap: Database.Database | undefined;
  try {
    snap = new Database(dbFile, { readonly: true, fileMustExist: true });
    const schema = maintenanceSchemaProblem(snap);
    if (schema) problems.push(`база в копии: ${schema}`);
    else {
      if (snap.pragma("integrity_check", { simple: true }) !== "ok") problems.push("integrity_check базы в копии не прошёл");
      if ((snap.pragma("foreign_key_check") as unknown[]).length > 0) problems.push("в базе копии нарушены внешние ключи");
      const leases = (snap.prepare("SELECT COUNT(*) AS n FROM media_lease").get() as { n: number }).n;
      if (leases > 0) problems.push(`в базе копии осталась строка аренды (${leases}): она заблокировала бы уборку после восстановления`);
      const rows = snap.prepare("SELECT id, path, trashed_at FROM media WHERE source = 'uploaded'").all() as { id: number; path: string; trashed_at: string | null }[];
      for (const row of rows) {
        const name = fileNameOfRow(row.path);
        if (!name) problems.push(`нестандартный путь загрузки в базе копии: ${row.path}`);
        else if (row.trashed_at === null && !listed.has(name)) problems.push(`у загрузки ${row.id} (${row.path}) нет файла в копии`);
      }
    }
  } catch (error) {
    problems.push(`базу в копии не удалось открыть: ${(error as Error).message}`);
  } finally {
    snap?.close();
  }
  return { manifest, problems };
}

export interface RestoreResult {
  db: string;
  media: string;
  files: number;
}

export async function restoreBackup(options: { backupDir: string; dbTarget: string; mediaTarget: string }): Promise<RestoreResult> {
  const root = path.resolve(options.backupDir);
  const dbTarget = path.resolve(options.dbTarget);
  const mediaTarget = path.resolve(options.mediaTarget);

  const refusals: string[] = [];
  for (const candidate of [dbTarget, `${dbTarget}-wal`, `${dbTarget}-shm`]) {
    if (fs.existsSync(candidate)) refusals.push(`цель уже существует: ${candidate} — восстановление ничего не перезаписывает`);
  }
  if (fs.existsSync(mediaTarget) && (!fs.statSync(mediaTarget).isDirectory() || fs.readdirSync(mediaTarget).length > 0)) {
    refusals.push(`папка фото ${mediaTarget} существует и не пуста — восстановление ничего не перезаписывает`);
  }
  if (path.resolve(root) === dbTarget || mediaTarget.startsWith(root + path.sep) || dbTarget.startsWith(root + path.sep)) {
    refusals.push("цель восстановления лежит внутри самой копии");
  }
  if (refusals.length > 0) throw new RestoreError(refusals);

  const check = await verifyBackupDir(root);
  if (check.problems.length > 0 || !check.manifest) throw new RestoreError(["копия не прошла проверку:", ...check.problems.map((p) => `  ${p}`)]);
  const manifest = check.manifest;

  const dbStage = `${dbTarget}.restoring`;
  const mediaStage = `${mediaTarget}.restoring`;
  const created: string[] = [];
  let mediaPlaced = false;
  try {
    await fsp.mkdir(path.dirname(dbTarget), { recursive: true });
    await fsp.mkdir(path.dirname(mediaTarget), { recursive: true });
    await fsp.rm(dbStage, { force: true });
    await fsp.rm(mediaStage, { recursive: true, force: true });
    created.push(mediaStage, dbStage);
    await fsp.mkdir(mediaStage);
    for (const item of manifest.media) {
      await fsp.copyFile(path.join(root, BACKUP_MEDIA_DIR, item.file), path.join(mediaStage, item.file), fs.constants.COPYFILE_EXCL);
    }
    await fsp.copyFile(path.join(root, BACKUP_DB_FILE), dbStage, fs.constants.COPYFILE_EXCL);

    // Проверка уже скопированного, а не копии: между копированием и проверкой ничего не потерялось
    const staged = new Database(dbStage, { readonly: true });
    try {
      const report = verifyMediaState(staged, mediaStage, { deep: true });
      const problems = [
        ...report.errors,
        ...(staged.pragma("integrity_check", { simple: true }) === "ok" ? [] : ["integrity_check не прошёл"]),
        ...((staged.pragma("foreign_key_check") as unknown[]).length > 0 ? ["нарушены внешние ключи"] : []),
        ...((staged.prepare("SELECT COUNT(*) AS n FROM media_lease").get() as { n: number }).n > 0 ? ["в базе есть аренда"] : []),
      ];
      if (problems.length > 0) throw new RestoreError(["восстановленные данные не прошли проверку:", ...problems.map((p) => `  ${p}`)]);
    } finally {
      staged.close();
    }

    if (fs.existsSync(mediaTarget)) await fsp.rmdir(mediaTarget); // пустая, проверено выше
    await fsp.rename(mediaStage, mediaTarget);
    mediaPlaced = true;
    await fsp.rename(dbStage, dbTarget);
    return { db: dbTarget, media: mediaTarget, files: manifest.media.length };
  } catch (error) {
    for (const item of created) await fsp.rm(item, { recursive: true, force: true }).catch(() => undefined);
    // Папка фото уже на месте, а база не легла: цель была новой или пустой — убираем созданное
    if (mediaPlaced) await fsp.rm(mediaTarget, { recursive: true, force: true }).catch(() => undefined);
    throw error;
  }
}
