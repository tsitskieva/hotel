import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import type Database from "better-sqlite3";
import { registerUploadedMedia } from "@/lib/db/mediaLifecycle";
import {
  MAX_UPLOAD_BYTES,
  MEDIA_URL_PREFIX,
  UPLOAD_ADMISSION_SLOTS,
  UPLOAD_PROCESSING_SLOTS,
  UPLOAD_QUEUE_WAIT_MS,
  UPLOAD_READ_IDLE_MS,
  UPLOAD_READ_TOTAL_MS,
} from "@/lib/media/limits";
import { ImageRejected, normalizeImage, type MasterImage, type RejectCode } from "@/lib/media/process";

/**
 * Приём загрузки изображения (задача C7, M2). Не знает про HTTP-фреймворк: на входе поток тела,
 * заголовок длины и сигнал отмены, на выходе — результат или причина отказа.
 *
 *   допуск (2 слота, сверх — сразу отказ, тело не читается)
 *   → чтение тела во временный файл (предел байтов, общий срок, простой, отмена)
 *   → слот обработки (1; ожидание ограничено и отменяемо)
 *   → normalizeImage (sharp)
 *   → публикация: файл на место и строка media — под одной блокировкой записи базы
 *
 * Ресурсы. Допуск занят от первого байта до конца обработки, слот обработки — только на время
 * sharp. Клиент ушёл (сигнал отмены или обрыв потока): ожидание и чтение прекращаются сразу, но
 * начавшуюся обработку нельзя остановить мгновенно — оба слота и временный файл освобождаются,
 * когда sharp действительно закончил, а результат не публикуется. Зависший sharp удерживает слот
 * до своего таймаута (SHARP_TIMEOUT_SECONDS останавливает пиксельную часть, не чтение и не очередь).
 *
 * Файлы. Всё пишется во временную папку MEDIA_DIR/.tmp под именем `<pid>-<случайное>.part`;
 * итоговое имя — полный sha256 мастера: одинаковое содержимое — один файл. Модуль удаляет только
 * собственные временные файлы; общая уборка (старые .part, файлы без строки) — M3, она трогает
 * лишь файлы старше часа, когда никакая загрузка не может быть активной.
 *
 * Модуль не импортирует `@/lib/db`: соединение и папка — параметры.
 */

export type UploadErrorCode =
  | RejectCode
  | "busy"
  | "queue_timeout"
  | "too_large"
  | "bad_length"
  | "length_mismatch"
  | "empty"
  | "upload_timeout"
  | "client_aborted"
  | "storage_error";

const STATUS: Record<UploadErrorCode, number> = {
  busy: 503,
  queue_timeout: 503,
  too_large: 413,
  bad_length: 400,
  length_mismatch: 400,
  empty: 400,
  upload_timeout: 408,
  client_aborted: 499,
  storage_error: 500,
  heic_unsupported: 415,
  unsupported_format: 415,
  animated_unsupported: 415,
  invalid_image: 422,
  too_many_pixels: 422,
  too_large_side: 422,
  processing_timeout: 422,
};

const TEXT: Partial<Record<UploadErrorCode, string>> = {
  busy: "Сейчас обрабатываются другие загрузки. Подождите немного и повторите.",
  queue_timeout: "Сервер занят обработкой других изображений. Повторите загрузку через минуту.",
  too_large: `Файл слишком большой: не более ${Math.round(MAX_UPLOAD_BYTES / 1024 / 1024)} МБ.`,
  bad_length: "Некорректный запрос загрузки.",
  length_mismatch: "Файл передан не полностью. Повторите загрузку.",
  empty: "Файл пустой.",
  upload_timeout: "Загрузка шла слишком долго или остановилась. Повторите.",
  client_aborted: "Загрузка отменена.",
  storage_error: "Не удалось сохранить изображение. Повторите позже; если ошибка повторяется, сообщите разработчику.",
};

export class UploadFailure extends Error {
  constructor(readonly code: UploadErrorCode, message?: string) {
    super(message ?? TEXT[code] ?? code);
  }
}

export interface UploadedImage {
  id: number;
  /** Публичный адрес мастера: /media/<sha256>.<jpg|webp> */
  path: string;
  width: number;
  height: number;
  bytes: number;
  mime: string;
}

export type UploadResult =
  | { ok: true; media: UploadedImage; outcome: "created" | "revived" | "existing" }
  | { ok: false; error: UploadErrorCode; status: number; message: string };

// ── Слоты ─────────────────────────────────────────────────────────────────────────────

interface Waiter {
  resolve: (release: () => void) => void;
  reject: (error: UploadFailure) => void;
  timer: ReturnType<typeof setTimeout>;
  cleanup: () => void;
}

/** Счётчик слотов; слот возвращается один раз (повторный вызов release ничего не делает) */
export class Gate {
  active = 0;
  private waiters: Waiter[] = [];
  constructor(readonly limit: number) {}

  get waiting(): number {
    return this.waiters.length;
  }

  private grant(): () => void {
    this.active++;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.active--;
      this.wake();
    };
  }

  tryAcquire(): (() => void) | null {
    return this.active < this.limit ? this.grant() : null;
  }

  /** Ждать слот не дольше timeoutMs; отмена снимает ожидание сразу */
  acquire(signal: AbortSignal, timeoutMs: number): Promise<() => void> {
    const free = this.active < this.limit ? this.grant() : null;
    if (free) return Promise.resolve(free);
    if (signal.aborted) return Promise.reject(new UploadFailure("client_aborted"));
    return new Promise((resolve, reject) => {
      const waiter: Waiter = {
        resolve,
        reject,
        timer: setTimeout(() => {
          waiter.cleanup();
          reject(new UploadFailure("queue_timeout"));
        }, timeoutMs),
        cleanup: () => {
          clearTimeout(waiter.timer);
          signal.removeEventListener("abort", onAbort);
          this.waiters = this.waiters.filter((w) => w !== waiter);
        },
      };
      const onAbort = () => {
        waiter.cleanup();
        reject(new UploadFailure("client_aborted"));
      };
      signal.addEventListener("abort", onAbort, { once: true });
      this.waiters.push(waiter);
    });
  }

  private wake(): void {
    while (this.active < this.limit && this.waiters.length > 0) {
      const next = this.waiters.shift()!;
      next.cleanup();
      next.resolve(this.grant());
    }
  }
}

export interface UploadGates {
  admission: Gate;
  processing: Gate;
}

export function createGates(admission = UPLOAD_ADMISSION_SLOTS, processing = UPLOAD_PROCESSING_SLOTS): UploadGates {
  return { admission: new Gate(admission), processing: new Gate(processing) };
}

declare global {
  var __mediaUploadGates: UploadGates | undefined;
}

/** Один набор слотов на процесс, даже если модуль загружен в нескольких бандлах (dev) */
export function defaultGates(): UploadGates {
  return (globalThis.__mediaUploadGates ??= createGates());
}

// ── Приём ─────────────────────────────────────────────────────────────────────────────

export interface UploadLimits {
  maxBytes: number;
  readTotalMs: number;
  readIdleMs: number;
  queueWaitMs: number;
}

export interface UploadDeps {
  /** Обработка файла в мастер; подменяется в проверках, чтобы удержать слот или упасть в нужный момент */
  processImage: (filePath: string) => Promise<MasterImage>;
}

export interface UploadInput {
  body: ReadableStream<Uint8Array> | null;
  /** Значение заголовка Content-Length как есть; null — заголовка нет (chunked) */
  contentLength: string | null;
  signal: AbortSignal;
  db: Database.Database;
  mediaDir: string;
}

export interface UploadOptions {
  limits?: Partial<UploadLimits>;
  deps?: Partial<UploadDeps>;
  gates?: UploadGates;
}

const DEFAULT_LIMITS: UploadLimits = {
  maxBytes: MAX_UPLOAD_BYTES,
  readTotalMs: UPLOAD_READ_TOTAL_MS,
  readIdleMs: UPLOAD_READ_IDLE_MS,
  queueWaitMs: UPLOAD_QUEUE_WAIT_MS,
};

const unlinkQuiet = (file: string | undefined) => {
  if (!file) return Promise.resolve();
  return fsp.unlink(file).catch(() => undefined);
};

export function mediaTempDir(mediaDir: string): string {
  return path.join(mediaDir, ".tmp");
}

function tempFile(mediaDir: string): string {
  return path.join(mediaTempDir(mediaDir), `${process.pid}-${randomUUID()}.part`);
}

function storageError(error: unknown): UploadFailure {
  console.error("[media] ошибка хранилища:", error);
  return new UploadFailure("storage_error");
}

/** Один read() потока с простоем и отменой; обрыв потока — отмена клиентом */
function readChunk(reader: ReadableStreamDefaultReader<Uint8Array>, waitMs: number, signal: AbortSignal): Promise<ReadableStreamReadResult<Uint8Array>> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (run: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal.removeEventListener("abort", onAbort);
      run();
    };
    const timer = setTimeout(() => finish(() => reject(new UploadFailure("upload_timeout"))), waitMs);
    const onAbort = () => finish(() => reject(new UploadFailure("client_aborted")));
    if (signal.aborted) return onAbort();
    signal.addEventListener("abort", onAbort, { once: true });
    reader.read().then(
      (result) => finish(() => resolve(result)),
      () => finish(() => reject(new UploadFailure("client_aborted")))
    );
  });
}

/** Тело запроса — во временный файл. Возвращает число записанных байт */
async function readBodyToFile(
  body: ReadableStream<Uint8Array>,
  file: string,
  declared: number | null,
  limits: UploadLimits,
  signal: AbortSignal
): Promise<number> {
  const reader = body.getReader();
  const deadline = Date.now() + limits.readTotalMs;
  let handle: fsp.FileHandle | undefined;
  let received = 0;
  try {
    try {
      handle = await fsp.open(file, "wx", 0o600);
    } catch (error) {
      throw storageError(error);
    }
    for (;;) {
      const left = deadline - Date.now();
      if (left <= 0) throw new UploadFailure("upload_timeout");
      const { done, value } = await readChunk(reader, Math.min(limits.readIdleMs, left), signal);
      if (done) break;
      received += value.byteLength;
      if (received > limits.maxBytes) throw new UploadFailure("too_large");
      try {
        await handle.write(value);
      } catch (error) {
        throw storageError(error);
      }
    }
    if (received === 0) throw new UploadFailure("empty");
    if (declared !== null && declared !== received) throw new UploadFailure("length_mismatch");
    try {
      await handle.sync();
    } catch (error) {
      throw storageError(error);
    }
    return received;
  } catch (error) {
    // Остановить источник: клиент больше не нужен
    reader.cancel().catch(() => undefined);
    throw error;
  } finally {
    await handle?.close().catch(() => undefined);
  }
}

/** Ждать результат работы, но не дольше, чем клиент: работа при этом не прерывается */
function raceAbort<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const onAbort = () => reject(new UploadFailure("client_aborted"));
    if (signal.aborted) return onAbort();
    signal.addEventListener("abort", onAbort, { once: true });
    work.then(
      (value) => {
        signal.removeEventListener("abort", onAbort);
        resolve(value);
      },
      (error) => {
        signal.removeEventListener("abort", onAbort);
        reject(error);
      }
    );
  });
}

const sha256File = (file: string) => createHash("sha256").update(fs.readFileSync(file)).digest("hex");

function fsyncDir(dir: string): void {
  try {
    const fd = fs.openSync(dir, "r");
    try {
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    // Не на всех файловых системах каталог открывается для fsync: запись файла уже сделана
  }
}

/**
 * Положить мастер на итоговое место (под блокировкой записи базы). Итоговое имя — sha256 содержимого:
 * уже лежит тот же файл — ничего не делаем; лежит другой (повреждён) — заменяем правильным атомарным
 * переименованием. Возвращает true, если файла не было и его создали мы
 */
function placeMasterFile(tempPath: string, finalPath: string, master: MasterImage): boolean {
  let stat: fs.Stats | undefined;
  try {
    stat = fs.statSync(finalPath);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  if (stat) {
    if (!stat.isFile()) throw new Error(`${finalPath} не файл`);
    if (stat.size === master.bytes && sha256File(finalPath) === master.sha256) return false;
    console.warn(`[media] файл ${path.basename(finalPath)} не совпал со своим хэшем — заменён правильным`);
  }
  fs.chmodSync(tempPath, 0o644);
  fs.renameSync(tempPath, finalPath);
  fsyncDir(path.dirname(finalPath));
  return stat === undefined;
}

async function publish(master: MasterImage, input: UploadInput): Promise<UploadResult & { ok: true }> {
  const fileName = `${master.sha256}.${master.ext}`;
  const finalPath = path.join(input.mediaDir, fileName);
  const publicPath = `${MEDIA_URL_PREFIX}${fileName}`;
  const tempPath = tempFile(input.mediaDir);
  try {
    const handle = await fsp.open(tempPath, "wx", 0o600);
    try {
      await handle.writeFile(master.data);
      await handle.sync();
    } finally {
      await handle.close();
    }
    let created = false;
    const registered = registerUploadedMedia(input.db, publicPath, {
      metadata: { width: master.width, height: master.height, bytes: master.bytes, mime: master.mime },
      placeFile: () => {
        created = placeMasterFile(tempPath, finalPath, master);
      },
      // Строка не записалась: файл, который положили мы, пока никто другой не мог занять (блокировка записи)
      onFailure: () => {
        if (created) fs.rmSync(finalPath, { force: true });
      },
    });
    return {
      ok: true,
      outcome: registered.outcome,
      media: { id: registered.id, path: publicPath, width: master.width, height: master.height, bytes: master.bytes, mime: master.mime },
    };
  } catch (error) {
    throw storageError(error);
  } finally {
    await unlinkQuiet(tempPath);
  }
}

function failure(error: UploadErrorCode, message?: string): UploadResult & { ok: false } {
  return { ok: false, error, status: STATUS[error], message: message ?? TEXT[error] ?? error };
}

export async function ingestUpload(input: UploadInput, options: UploadOptions = {}): Promise<UploadResult> {
  const limits = { ...DEFAULT_LIMITS, ...options.limits };
  const processImage = options.deps?.processImage ?? normalizeImage;
  const gates = options.gates ?? defaultGates();

  const releaseAdmission = gates.admission.tryAcquire();
  if (!releaseAdmission) return failure("busy");

  // Дальше слоты и временный файл принадлежат либо этой функции, либо — после старта обработки —
  // самой обработке: она вернёт их, когда sharp действительно закончит
  let handedOver = false;
  let inputPath: string | undefined;
  try {
    let declared: number | null = null;
    if (input.contentLength !== null) {
      if (!/^\d+$/.test(input.contentLength.trim())) throw new UploadFailure("bad_length");
      declared = Number(input.contentLength.trim());
      if (declared > limits.maxBytes) throw new UploadFailure("too_large");
      if (declared === 0) throw new UploadFailure("empty");
    }
    if (!input.body) throw new UploadFailure("empty");
    if (input.signal.aborted) throw new UploadFailure("client_aborted");

    try {
      await fsp.mkdir(mediaTempDir(input.mediaDir), { recursive: true });
    } catch (error) {
      throw storageError(error);
    }
    inputPath = tempFile(input.mediaDir);
    await readBodyToFile(input.body, inputPath, declared, limits, input.signal);

    const releaseProcessing = await gates.processing.acquire(input.signal, limits.queueWaitMs);
    const file = inputPath;
    const work = (async () => {
      try {
        return await processImage(file);
      } finally {
        releaseProcessing();
        releaseAdmission();
        await unlinkQuiet(file);
      }
    })();
    handedOver = true;
    // Результат брошенной работы нужно «прочитать», иначе отказ после ухода клиента — необработанный
    work.catch(() => undefined);

    const master = await raceAbort(work, input.signal);
    if (input.signal.aborted) throw new UploadFailure("client_aborted");
    return await publish(master, input);
  } catch (error) {
    if (error instanceof UploadFailure) return failure(error.code, error.message);
    if (error instanceof ImageRejected) return failure(error.code, error.message);
    console.error("[media] непредвиденная ошибка загрузки:", error);
    return failure("storage_error");
  } finally {
    if (!handedOver) {
      releaseAdmission();
      await unlinkQuiet(inputPath);
    }
  }
}
