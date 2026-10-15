import {
  DOCUMENT_READ_IDLE_MS,
  DOCUMENT_READ_TOTAL_MS,
  DOCUMENT_UPLOAD_SLOTS,
  MAX_DOCUMENT_BYTES,
  checkPdfBytes,
} from "@/lib/documentFile";

/**
 * Приём тела запроса с PDF (загрузка и замена). Не знает про HTTP-фреймворк: на входе поток тела,
 * заголовок длины и сигнал отмены, на выходе — байты или причина отказа. Изображения C7 (sharp,
 * таблица media, слоты обработки) здесь не участвуют.
 *
 *   слот (DOCUMENT_UPLOAD_SLOTS, сверх — сразу `busy`, тело не читается)
 *   → чтение тела в память: размер считается по реально прочитанным байтам, а не по заголовку;
 *     общий срок, простой, отмена клиентом
 *   → проверка формата по содержимому (checkPdfBytes)
 *
 * Слот освобождается в `finally` при любом исходе: успех, отказ, таймаут, обрыв клиента, исключение.
 * На диск ничего не пишется (временных файлов нет), в базу — только вызывающая сторона и только
 * после успешного чтения целиком, поэтому прерванная загрузка не оставляет следов.
 */

export type DocumentUploadError =
  | "busy"
  | "too_large"
  | "bad_length"
  | "length_mismatch"
  | "empty"
  | "upload_timeout"
  | "client_aborted"
  | "read_failed"
  | "not_pdf"
  | "truncated";

export const DOCUMENT_UPLOAD_STATUS: Record<DocumentUploadError, number> = {
  busy: 503,
  too_large: 413,
  bad_length: 400,
  length_mismatch: 400,
  empty: 400,
  upload_timeout: 408,
  client_aborted: 499,
  read_failed: 500,
  not_pdf: 422,
  truncated: 422,
};

export const DOCUMENT_UPLOAD_TEXT: Record<DocumentUploadError, string> = {
  busy: "Сейчас принимаются другие загрузки. Подождите немного и повторите.",
  too_large: `Файл больше ${Math.round(MAX_DOCUMENT_BYTES / 1024 / 1024)} МБ. Уменьшите его (например, сохраните PDF с меньшим качеством изображений) и загрузите снова.`,
  bad_length: "Некорректный запрос загрузки.",
  length_mismatch: "Файл передан не полностью. Повторите загрузку.",
  empty: "Файл пустой.",
  upload_timeout: "Загрузка шла слишком долго или остановилась. Повторите.",
  client_aborted: "Загрузка отменена.",
  read_failed: "Не удалось принять файл. Повторите позже; если ошибка повторяется, сообщите разработчику.",
  not_pdf: "Это не PDF-файл. Загрузите документ в формате PDF.",
  truncated: "Файл похож на обрезанный или повреждённый PDF — не найден его конец. Сохраните документ заново и повторите загрузку.",
};

export type DocumentBodyResult = { ok: true; data: Buffer } | { ok: false; error: DocumentUploadError };

export interface DocumentBodyInput {
  body: ReadableStream<Uint8Array> | null;
  /** Значение заголовка Content-Length как есть; null — заголовка нет (chunked) */
  contentLength: string | null;
  signal: AbortSignal;
}

export interface DocumentBodyLimits {
  maxBytes: number;
  totalMs: number;
  idleMs: number;
}

const DEFAULT_LIMITS: DocumentBodyLimits = { maxBytes: MAX_DOCUMENT_BYTES, totalMs: DOCUMENT_READ_TOTAL_MS, idleMs: DOCUMENT_READ_IDLE_MS };

declare global {
  var __documentUploadSlots: { active: number } | undefined;
}

const slots = () => (globalThis.__documentUploadSlots ??= { active: 0 });

/** Занятых слотов сейчас — для проверок: после любого исхода должно быть 0 */
export const activeDocumentUploads = (): number => slots().active;

class Refusal extends Error {
  constructor(readonly code: DocumentUploadError) {
    super(code);
  }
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
    const timer = setTimeout(() => finish(() => reject(new Refusal("upload_timeout"))), waitMs);
    const onAbort = () => finish(() => reject(new Refusal("client_aborted")));
    if (signal.aborted) return onAbort();
    signal.addEventListener("abort", onAbort, { once: true });
    reader.read().then(
      (result) => finish(() => resolve(result)),
      () => finish(() => reject(new Refusal("client_aborted")))
    );
  });
}

async function readBody(input: DocumentBodyInput, limits: DocumentBodyLimits): Promise<Buffer> {
  let declared: number | null = null;
  if (input.contentLength !== null) {
    if (!/^\d+$/.test(input.contentLength.trim())) throw new Refusal("bad_length");
    declared = Number(input.contentLength.trim());
    if (declared > limits.maxBytes) throw new Refusal("too_large");
    if (declared === 0) throw new Refusal("empty");
  }
  if (!input.body) throw new Refusal("empty");
  if (input.signal.aborted) throw new Refusal("client_aborted");

  const reader = input.body.getReader();
  const deadline = Date.now() + limits.totalMs;
  const chunks: Uint8Array[] = [];
  let received = 0;
  try {
    for (;;) {
      const left = deadline - Date.now();
      if (left <= 0) throw new Refusal("upload_timeout");
      const { done, value } = await readChunk(reader, Math.min(limits.idleMs, left), input.signal);
      if (done) break;
      received += value.byteLength;
      // Предел — по реально прочитанным байтам: заголовок длины может лгать или отсутствовать
      if (received > limits.maxBytes) throw new Refusal("too_large");
      chunks.push(value);
    }
  } catch (error) {
    // Источник больше не нужен: остановить чтение
    reader.cancel().catch(() => undefined);
    throw error;
  }
  if (received === 0) throw new Refusal("empty");
  if (declared !== null && declared !== received) throw new Refusal("length_mismatch");
  return Buffer.concat(chunks, received);
}

/** Принять тело запроса как PDF. Слот занят от начала чтения до возврата и всегда освобождается */
export async function receiveDocument(input: DocumentBodyInput, limits: Partial<DocumentBodyLimits> = {}): Promise<DocumentBodyResult> {
  const state = slots();
  if (state.active >= DOCUMENT_UPLOAD_SLOTS) return { ok: false, error: "busy" };
  state.active++;
  try {
    const data = await readBody(input, { ...DEFAULT_LIMITS, ...limits });
    const check = checkPdfBytes(data);
    if (!check.ok) return { ok: false, error: check.code };
    return { ok: true, data };
  } catch (error) {
    if (error instanceof Refusal) return { ok: false, error: error.code };
    console.error("[documents] непредвиденная ошибка приёма файла:", error);
    return { ok: false, error: "read_failed" };
  } finally {
    state.active--;
  }
}
