import type Database from "better-sqlite3";
import { mediaReferenceKeys, unreferencedMediaSql } from "@/lib/db/mediaReferences";

/**
 * Жизненный цикл загрузок владельца в базе (задача C7, M1). Файлов здесь нет: перенос загруженного
 * файла на место и удаление файла с диска передаёт вызывающий код (M2–M3) функцией, и она
 * выполняется внутри той же транзакции, что и запись строки.
 *
 * Состояния строки media с source = 'uploaded':
 *   в обороте (trashed_at NULL) ── никто не использует ──► orphaned_at = момент пометки
 *   orphaned_at старше паузы и по-прежнему не используется ──► trashed_at (в корзине)
 *   в корзине ── физическое удаление (нет живой аренды копии) ──► строки нет
 *   в корзине ── повторная загрузка того же пути ──► снова в обороте
 * Привязка к месту показа снимает orphaned_at и не пускает строку из корзины — это делают
 * защитные триггеры (lib/db/mediaReferences.ts) для любого писателя. Демо-изображения
 * (static_demo) очистка не трогает никогда.
 *
 * Каждая операция — одна транзакция BEGIN IMMEDIATE: блокировка записи берётся до чтения, поэтому
 * проверка и изменение не перемежаются ни с другой операцией этого процесса, ни с соседним
 * процессом (сайт, npm-скрипт очистки, копия). Внутри уже открытой транзакции вызывающего кода
 * операция становится её частью.
 *
 * Моменты — UTC в формате SQLite ('ГГГГ-ММ-ДД ЧЧ:ММ:СС'), как media.created_at, по часам SQLite.
 * Параметр `now` — только для проверок: подставляет «сейчас».
 *
 * Модуль не импортирует `@/lib/db`: соединение — параметр (правило задачи 19).
 */

const UPLOADED = "uploaded";
const BACKUP_LEASE = "backup";
/** Пауза между пометкой «не используется» и выводом из оборота */
export const MEDIA_ORPHAN_GRACE_SECONDS = 24 * 60 * 60;
/** Самый длинный допустимый срок аренды за один захват или продление */
const MAX_LEASE_TTL_SECONDS = 24 * 60 * 60;

const TIMESTAMP = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/;

interface Clock {
  /** «Сейчас» для проверок, UTC 'ГГГГ-ММ-ДД ЧЧ:ММ:СС'; по умолчанию — часы SQLite */
  now?: string;
}

function nowOf(database: Database.Database, clock: Clock | undefined): string {
  if (clock?.now === undefined) return (database.prepare("SELECT datetime('now') AS now").get() as { now: string }).now;
  if (!TIMESTAMP.test(clock.now)) throw new Error(`[media] момент в формате ГГГГ-ММ-ДД ЧЧ:ММ:СС, получено: ${clock.now}`);
  return clock.now;
}

function shift(database: Database.Database, at: string, seconds: number): string {
  return (database.prepare("SELECT datetime(?, ?) AS at").get(at, `${seconds >= 0 ? "+" : ""}${seconds} seconds`) as { at: string }).at;
}

function immediate<T>(database: Database.Database, run: () => T): T {
  return database.transaction(run).immediate();
}

function positiveSeconds(name: string, value: number, max: number): void {
  if (!Number.isInteger(value) || value <= 0 || value > max) throw new Error(`[media] ${name}: целое число секунд от 1 до ${max}`);
}

// ── Использование ──────────────────────────────────────────────────────────────────────

/** Можно ли привязать изображение к месту показа. Окончательно решает триггер при записи связи */
export function mediaLinkState(database: Database.Database, mediaId: number): "ok" | "missing" | "trashed" {
  const row = database.prepare("SELECT trashed_at FROM media WHERE id = ?").get(mediaId) as { trashed_at: string | null } | undefined;
  if (!row) return "missing";
  return row.trashed_at === null ? "ok" : "trashed";
}

/** Используется ли изображение хоть одним местом показа (реестр lib/db/mediaReferences.ts) */
export function isMediaReferenced(database: Database.Database, mediaId: number): boolean {
  return mediaReferenceKeys(database, mediaId).length > 0;
}

// ── Очистка ────────────────────────────────────────────────────────────────────────────

/**
 * Пометить загрузки, которые никто не использует (orphaned_at = сейчас), и снять пометку с тех,
 * что снова используются. Уже помеченные не перепомечаются: пауза отсчитывается от первой
 * пометки. Демо и строки в корзине не трогает
 */
export function markUnusedUploads(database: Database.Database, clock?: Clock): { marked: number; cleared: number } {
  return immediate(database, () => {
    const now = nowOf(database, clock);
    const unused = unreferencedMediaSql("media.id");
    const cleared = database
      .prepare(
        `UPDATE media SET orphaned_at = NULL
         WHERE source = ? AND trashed_at IS NULL AND orphaned_at IS NOT NULL AND NOT (${unused})`
      )
      .run(UPLOADED).changes;
    const marked = database
      .prepare(
        `UPDATE media SET orphaned_at = ?
         WHERE source = ? AND trashed_at IS NULL AND orphaned_at IS NULL AND ${unused}`
      )
      .run(now, UPLOADED).changes;
    return { marked, cleared };
  });
}

/**
 * Вывести из оборота загрузки, помеченные не позже, чем `graceSeconds` назад, и по-прежнему никем
 * не используемые. Возвращает id выведенных. Используемое изображение и демо не выводятся
 */
export function trashUnusedUploads(
  database: Database.Database,
  options: Clock & { graceSeconds?: number } = {}
): number[] {
  const grace = options.graceSeconds ?? MEDIA_ORPHAN_GRACE_SECONDS;
  if (!Number.isInteger(grace) || grace < 0) throw new Error("[media] graceSeconds: целое число секунд от 0");
  return immediate(database, () => {
    const now = nowOf(database, options);
    const rows = database
      .prepare(
        `UPDATE media SET trashed_at = ?
         WHERE source = ? AND trashed_at IS NULL AND orphaned_at IS NOT NULL AND orphaned_at <= ?
           AND ${unreferencedMediaSql("media.id")}
         RETURNING id`
      )
      .all(now, UPLOADED, shift(database, now, -grace)) as { id: number }[];
    return rows.map((r) => r.id).sort((a, b) => a - b);
  });
}

/** Загрузки в корзине — кандидаты на физическое удаление */
export function listTrashedMedia(database: Database.Database): { id: number; path: string }[] {
  return database
    .prepare("SELECT id, path FROM media WHERE source = ? AND trashed_at IS NOT NULL ORDER BY id")
    .all(UPLOADED) as { id: number; path: string }[];
}

export type PhysicalDeletionResult = "deleted" | "missing" | "not_uploaded" | "not_trashed" | "referenced" | "backup_lease";

/**
 * Физическое удаление загрузки из корзины: проверка разрешения, `removeFile` и удаление строки —
 * под одной блокировкой записи. Разрешено, только если строка всё ещё в корзине (повторная
 * загрузка того же пути её не вернула), её никто не использует и нет живой аренды копии. Иначе
 * ничего не делается и возвращается причина. `removeFile` бросил — строка остаётся в корзине.
 * Сбой после удаления файла до фиксации оставляет строку в корзине без файла: следующий проход
 * удалит её (отсутствие файла `removeFile` обязан считать успехом)
 */
export function deleteTrashedMedia(
  database: Database.Database,
  mediaId: number,
  removeFile: (path: string) => void,
  clock?: Clock
): PhysicalDeletionResult {
  return immediate(database, () => {
    const row = database.prepare("SELECT source, path, trashed_at FROM media WHERE id = ?").get(mediaId) as
      | { source: string; path: string; trashed_at: string | null }
      | undefined;
    if (!row) return "missing";
    if (row.source !== UPLOADED) return "not_uploaded";
    if (row.trashed_at === null) return "not_trashed";
    if (isMediaReferenced(database, mediaId)) return "referenced";
    if (liveLease(database, nowOf(database, clock))) return "backup_lease";
    removeFile(row.path);
    database.prepare("DELETE FROM media WHERE id = ?").run(mediaId);
    return "deleted";
  });
}

// ── Загрузка и оживление ───────────────────────────────────────────────────────────────

export interface RegisteredUpload {
  id: number;
  /** created — новая строка; revived — вернулась из корзины; existing — уже была в обороте */
  outcome: "created" | "revived" | "existing";
}

/** Описание сохранённого мастера загрузки (lib/media/process.ts); один путь — одно содержимое */
export interface UploadedMediaMetadata {
  width: number;
  height: number;
  bytes: number;
  mime: string;
}

/**
 * Записать загрузку по её пути (один путь — одно содержимое) под одной блокировкой с `placeFile`,
 * который кладёт файл на место. Новая или вернувшаяся из корзины строка ждёт привязки
 * (orphaned_at = сейчас: без привязки её снова выведет очистка после паузы); используемая
 * остаётся без пометки. `placeFile` бросил — ничего не записано.
 *
 * `metadata` (M2) описывает сохранённый файл: пишется в новую строку и в возвращаемую в оборот
 * (содержимое по пути то же — размеры те же). `onFailure` вызывается под той же блокировкой записи,
 * если `placeFile` или запись строки не удались, до отката: так вызывающий код убирает только что
 * положенный им файл, пока никто другой не мог начать на него ссылаться
 */
export function registerUploadedMedia(
  database: Database.Database,
  mediaPath: string,
  options: Clock & { placeFile?: () => void; metadata?: UploadedMediaMetadata; onFailure?: () => void } = {}
): RegisteredUpload {
  if (mediaPath.trim() === "") throw new Error("[media] пустой путь загрузки");
  const meta = options.metadata ?? null;
  return immediate(database, () => {
    try {
      const now = nowOf(database, options);
      options.placeFile?.();
      const row = database.prepare("SELECT id, trashed_at FROM media WHERE source = ? AND path = ?").get(UPLOADED, mediaPath) as
        | { id: number; trashed_at: string | null }
        | undefined;
      if (!row) {
        const result = database
          .prepare("INSERT INTO media (source, path, orphaned_at, width, height, bytes, mime) VALUES (?, ?, ?, ?, ?, ?, ?)")
          .run(UPLOADED, mediaPath, now, meta?.width ?? null, meta?.height ?? null, meta?.bytes ?? null, meta?.mime ?? null);
        return { id: Number(result.lastInsertRowid), outcome: "created" as const };
      }
      const orphanedAt = isMediaReferenced(database, row.id) ? null : now;
      database
        .prepare(
          `UPDATE media SET trashed_at = NULL, orphaned_at = ?,
             width = COALESCE(?, width), height = COALESCE(?, height), bytes = COALESCE(?, bytes), mime = COALESCE(?, mime)
           WHERE id = ?`
        )
        .run(orphanedAt, meta?.width ?? null, meta?.height ?? null, meta?.bytes ?? null, meta?.mime ?? null, row.id);
      return { id: row.id, outcome: row.trashed_at === null ? ("existing" as const) : ("revived" as const) };
    } catch (error) {
      options.onFailure?.();
      throw error;
    }
  });
}

// ── Аренда копии ───────────────────────────────────────────────────────────────────────

function liveLease(database: Database.Database, now: string): { holder: string; expires_at: string } | undefined {
  return database.prepare("SELECT holder, expires_at FROM media_lease WHERE key = ? AND expires_at > ?").get(BACKUP_LEASE, now) as
    | { holder: string; expires_at: string }
    | undefined;
}

/** Есть ли живая аренда копии: пока есть — файлы изображений с диска не удаляются */
export function hasLiveBackupLease(database: Database.Database, clock?: Clock): boolean {
  return liveLease(database, nowOf(database, clock)) !== undefined;
}

export type LeaseResult = { ok: true; expiresAt: string } | { ok: false; error: "busy"; expiresAt: string } | { ok: false; error: "lost" };

/**
 * Захватить аренду копии на `ttlSeconds`. Живая аренда (любого holder, в том числе своя) — отказ
 * `busy`: одна копия за раз, своё продление — renewBackupLease. Истёкшая перезаписывается
 */
export function acquireBackupLease(database: Database.Database, holder: string, ttlSeconds: number, clock?: Clock): LeaseResult {
  if (holder.trim() === "") throw new Error("[media] пустой holder аренды");
  positiveSeconds("ttlSeconds", ttlSeconds, MAX_LEASE_TTL_SECONDS);
  return immediate(database, () => {
    const now = nowOf(database, clock);
    const live = liveLease(database, now);
    if (live) return { ok: false, error: "busy", expiresAt: live.expires_at };
    const expiresAt = shift(database, now, ttlSeconds);
    database
      .prepare(
        `INSERT INTO media_lease (key, holder, expires_at) VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET holder = excluded.holder, expires_at = excluded.expires_at`
      )
      .run(BACKUP_LEASE, holder, expiresAt);
    return { ok: true, expiresAt };
  });
}

/**
 * Продлить свою живую аренду: срок — `ttlSeconds` от «сейчас». Чужая или уже истёкшая (даже своя:
 * защита прерывалась, очистка могла удалить файлы) — `lost`, ничего не меняется
 */
export function renewBackupLease(database: Database.Database, holder: string, ttlSeconds: number, clock?: Clock): LeaseResult {
  positiveSeconds("ttlSeconds", ttlSeconds, MAX_LEASE_TTL_SECONDS);
  return immediate(database, () => {
    const now = nowOf(database, clock);
    const expiresAt = shift(database, now, ttlSeconds);
    const changed = database
      .prepare("UPDATE media_lease SET expires_at = ? WHERE key = ? AND holder = ? AND expires_at > ?")
      .run(expiresAt, BACKUP_LEASE, holder, now).changes;
    return changed === 1 ? { ok: true, expiresAt } : { ok: false, error: "lost" };
  });
}

/**
 * Снять свою аренду. released — была живой до этого момента; expired — своя, но уже истекла
 * (копия, которую она защищала, недействительна; строка всё равно снимается); not_holder — чужая
 * или её нет: ничего не меняется
 */
export function releaseBackupLease(database: Database.Database, holder: string, clock?: Clock): "released" | "expired" | "not_holder" {
  return immediate(database, () => {
    const now = nowOf(database, clock);
    const row = database.prepare("SELECT expires_at FROM media_lease WHERE key = ? AND holder = ?").get(BACKUP_LEASE, holder) as
      | { expires_at: string }
      | undefined;
    if (!row) return "not_holder";
    database.prepare("DELETE FROM media_lease WHERE key = ? AND holder = ?").run(BACKUP_LEASE, holder);
    return row.expires_at > now ? "released" : "expired";
  });
}

/**
 * Стереть аренды в снимке базы — только в файле снимка или в восстановленной базе до запуска
 * службы, никогда в рабочей: снимок снимается под живой арендой, и без этого восстановленная база
 * держала бы очистку до истечения срока
 */
export function clearBackupLeases(snapshot: Database.Database): number {
  return snapshot.prepare("DELETE FROM media_lease").run().changes;
}
