import { MAX_UPLOAD_BYTES } from "@/lib/media/limits";

/**
 * Загрузка изображения из админки (задача C7, M4): вызов готовой ручки POST /api/admin/media (M2).
 * Только для браузера. Тело запроса — сам файл; ответ сервера с кодом и текстом отказа показывается
 * как есть, а то, что вернул не наш сервер (прокси, обрыв), переводится в понятную фразу.
 */

export interface UploadedMediaInfo {
  id: number;
  path: string;
  width: number;
  height: number;
  bytes: number;
  mime: string;
}

export type UploadOutcome = { ok: true; media: UploadedMediaInfo; reused: boolean } | { ok: false; message: string; aborted?: boolean };

export const UPLOAD_ACCEPT = "image/jpeg,image/png,image/webp";

/** Отказ до отправки: файл заведомо не пройдёт. Пустая строка — отправлять можно */
export function preflightProblem(file: Pick<File, "name" | "size">): string | null {
  if (file.size === 0) return `«${file.name}»: файл пустой.`;
  if (file.size > MAX_UPLOAD_BYTES) {
    return `«${file.name}»: файл больше ${Math.round(MAX_UPLOAD_BYTES / 1024 / 1024)} МБ. Уменьшите его и загрузите снова.`;
  }
  return null;
}

function fallbackMessage(status: number): string {
  switch (status) {
    case 403:
      return "Запрос отклонён: не удалось подтвердить источник. Обновите страницу и повторите.";
    case 408:
      return "Загрузка шла слишком долго или остановилась. Повторите.";
    case 413:
      return "Файл слишком большой для сервера. Уменьшите его и загрузите снова.";
    case 503:
      return "Сервер сейчас занят другими загрузками. Подождите немного и повторите.";
    default:
      return status >= 500 ? "Сервер не смог принять файл. Повторите позже." : "Файл не принят. Проверьте, что это фото в формате JPEG, PNG или WebP.";
  }
}

export async function uploadImage(file: File, signal?: AbortSignal): Promise<UploadOutcome> {
  let response: Response;
  try {
    response = await fetch("/api/admin/media", {
      method: "POST",
      headers: { "Content-Type": file.type || "application/octet-stream" },
      body: file,
      signal,
    });
  } catch (error) {
    if ((error as Error).name === "AbortError") return { ok: false, message: `«${file.name}»: загрузка отменена.`, aborted: true };
    return { ok: false, message: `«${file.name}»: нет связи с сервером. Проверьте интернет и повторите.` };
  }
  if (response.status === 401) {
    window.location.assign("/admin/login");
    return { ok: false, message: "Нужно войти заново." };
  }
  const data = (await response.json().catch(() => null)) as { media?: UploadedMediaInfo; outcome?: string; message?: string } | null;
  if (response.ok && data?.media) return { ok: true, media: data.media, reused: data.outcome === "existing" };
  const detail = typeof data?.message === "string" && data.message !== "" ? data.message : fallbackMessage(response.status);
  return { ok: false, message: `«${file.name}»: ${detail}` };
}
