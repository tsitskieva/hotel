import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import {
  MASTER_JPEG_QUALITY,
  MASTER_MAX_SIDE,
  MASTER_WEBP_ALPHA_QUALITY,
  MASTER_WEBP_QUALITY,
  MAX_INPUT_PIXELS,
  MAX_INPUT_SIDE,
  SHARP_TIMEOUT_SECONDS,
} from "@/lib/media/limits";
import { sharp } from "@/lib/media/sharp";

/**
 * Проверка и нормализация загруженного изображения в мастер (задача C7, M2):
 *   проверка по содержимому → метаданные заголовка и лимиты → поворот по EXIF → перевод цвета в
 *   sRGB → уменьшение до MASTER_MAX_SIDE (без увеличения) → сжатие → метаданные не копируются.
 * Результат — единственный сохраняемый файл: оригинал не хранится.
 *
 * Расширению, MIME браузера и имени файла не доверяем: формат определяет сигнатура в начале файла
 * (до sharp — SVG, GIF, HEIC и прочее отказываются понятным текстом, а не общей ошибкой декодера),
 * затем sharp обязан прочитать файл целиком (`failOn: "error"`: обрезанный и повреждённый файл —
 * отказ, а не наполовину серая картинка) и назвать тот же формат.
 *
 * Формат мастера: без прозрачности — JPEG (mozjpeg, q90); с настоящей прозрачностью — WebP с
 * альфой (q90, альфа без потерь). Файл с альфа-каналом, где все пиксели непрозрачны (частая
 * выгрузка из редакторов), идёт как обычный JPEG.
 *
 * Модуль не знает ни о базе, ни о HTTP: на входе путь к файлу, на выходе байты мастера.
 */

export type RejectCode =
  | "heic_unsupported"
  | "unsupported_format"
  | "animated_unsupported"
  | "invalid_image"
  | "too_many_pixels"
  | "too_large_side"
  | "processing_timeout";

const MESSAGES: Record<RejectCode, string> = {
  heic_unsupported:
    "Фото в формате HEIC/HEIF пока не поддерживаются. Сохраните его как JPEG (на iPhone: «Настройки» → «Камера» → «Форматы» → «Наиболее совместимый», либо экспортируйте в JPEG на компьютере) и загрузите снова.",
  unsupported_format: "Этот формат не поддерживается. Загрузите изображение в формате JPEG, PNG или WebP.",
  animated_unsupported: "Анимированные изображения не поддерживаются. Загрузите обычное изображение в формате JPEG, PNG или WebP.",
  invalid_image: "Файл повреждён или не является изображением в формате JPEG, PNG или WebP. Сохраните фото заново и загрузите ещё раз.",
  too_many_pixels: `Изображение слишком большое: не более ${Math.round(MAX_INPUT_PIXELS / 1e6)} мегапикселей. Уменьшите его и загрузите снова.`,
  too_large_side: `Сторона изображения не должна быть больше ${MAX_INPUT_SIDE} px. Уменьшите изображение и загрузите снова.`,
  processing_timeout: "Не удалось обработать изображение за отведённое время. Уменьшите его и загрузите снова.",
};

export class ImageRejected extends Error {
  constructor(readonly code: RejectCode) {
    super(MESSAGES[code]);
  }
}

export type SniffedFormat = "jpeg" | "png" | "webp" | "heic" | "avif" | "gif" | "svg" | "tiff" | "bmp" | "unknown";

/** Формат по первым байтам файла. Расширение и заявленный тип не участвуют */
export function sniffFormat(head: Buffer): SniffedFormat {
  if (head.length >= 3 && head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return "jpeg";
  if (head.length >= 8 && head.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "png";
  if (head.length >= 12 && head.toString("latin1", 0, 4) === "RIFF" && head.toString("latin1", 8, 12) === "WEBP") return "webp";
  if (head.length >= 12 && head.toString("latin1", 4, 8) === "ftyp") {
    // Основной и совместимые бренды ISO BMFF: avif и heic делят контейнер
    const brands: string[] = [];
    for (let i = 8; i + 4 <= Math.min(head.length, 64); i += 4) if (i !== 12) brands.push(head.toString("latin1", i, i + 4));
    if (brands.some((b) => b === "avif" || b === "avis")) return "avif";
    if (brands.some((b) => ["heic", "heix", "hevc", "hevx", "heim", "heis", "hevm", "hevs", "mif1", "msf1"].includes(b))) return "heic";
    return "unknown";
  }
  if (head.length >= 6 && /^GIF8[79]a/.test(head.toString("latin1", 0, 6))) return "gif";
  if (head.length >= 4 && (head.subarray(0, 4).equals(Buffer.from("II*\0", "latin1")) || head.subarray(0, 4).equals(Buffer.from("MM\0*", "latin1")))) return "tiff";
  if (head.length >= 2 && head[0] === 0x42 && head[1] === 0x4d) return "bmp";
  const text = head.toString("utf8").replace(/^﻿/, "").trimStart().slice(0, 256).toLowerCase();
  if (text.startsWith("<svg") || text.startsWith("<?xml") || text.startsWith("<!doctype svg")) return "svg";
  return "unknown";
}

export interface MasterImage {
  data: Buffer;
  width: number;
  height: number;
  bytes: number;
  mime: "image/jpeg" | "image/webp";
  ext: "jpg" | "webp";
  /** Полный sha256 байтов мастера, 64 hex: ключ хранения */
  sha256: string;
  hasAlpha: boolean;
}

const READ_HEAD_BYTES = 512;

function reject(code: RejectCode): never {
  throw new ImageRejected(code);
}

/** Ошибки файловой системы и прочее непредвиденное — не вина файла: пробрасываем как есть */
function asRejection(error: unknown): never {
  if (error instanceof ImageRejected) throw error;
  const message = error instanceof Error ? error.message : String(error);
  const code = (error as NodeJS.ErrnoException | undefined)?.code;
  if (typeof code === "string" && /^E[A-Z]+$/.test(code)) throw error;
  if (/timeout/i.test(message)) reject("processing_timeout");
  if (/pixel limit/i.test(message)) reject("too_many_pixels");
  return reject("invalid_image");
}

async function readHead(filePath: string): Promise<Buffer> {
  const handle = await fs.open(filePath, "r");
  try {
    const { bytesRead, buffer } = await handle.read(Buffer.alloc(READ_HEAD_BYTES), 0, READ_HEAD_BYTES, 0);
    return buffer.subarray(0, bytesRead);
  } finally {
    await handle.close();
  }
}

const input = (filePath: string) =>
  sharp(filePath, { limitInputPixels: MAX_INPUT_PIXELS, failOn: "error", sequentialRead: true });

const fit = { width: MASTER_MAX_SIDE, height: MASTER_MAX_SIDE, fit: "inside", withoutEnlargement: true } as const;

const sha256 = (data: Buffer) => createHash("sha256").update(data).digest("hex");

export async function normalizeImage(filePath: string): Promise<MasterImage> {
  try {
    const sniffed = sniffFormat(await readHead(filePath));
    if (sniffed === "heic") reject("heic_unsupported");
    if (sniffed !== "jpeg" && sniffed !== "png" && sniffed !== "webp") reject("unsupported_format");

    // Заголовок: формат, размеры, число кадров, прозрачность — без полного декодирования
    const meta = await input(filePath).metadata();
    if (meta.format !== sniffed) reject("invalid_image");
    if ((meta.pages ?? 1) > 1) reject("animated_unsupported");
    if (!meta.width || !meta.height) reject("invalid_image");
    if (meta.width * meta.height > MAX_INPUT_PIXELS) reject("too_many_pixels");
    if (Math.max(meta.width, meta.height) > MAX_INPUT_SIDE) reject("too_large_side");

    // Поворот по EXIF, перевод встроенного профиля (Display P3, Adobe RGB, CMYK) в sRGB — по
    // умолчанию в sharp; метаданные (EXIF, GPS, XMP, ICC) в результат не попадают, пока не
    // вызван withMetadata — здесь он не вызывается
    if (!meta.hasAlpha) {
      const { data, info } = await input(filePath)
        .rotate()
        .resize(fit)
        .jpeg({ quality: MASTER_JPEG_QUALITY, mozjpeg: true })
        .timeout({ seconds: SHARP_TIMEOUT_SECONDS })
        .toBuffer({ resolveWithObject: true });
      return master(data, info.width, info.height, "jpg", false);
    }

    // Есть альфа-канал: сначала сырые пиксели RGBA нужного размера, потом решение по прозрачности
    const raw = await input(filePath)
      .rotate()
      .resize(fit)
      .toColourspace("srgb")
      .ensureAlpha()
      .raw({ depth: "uchar" })
      .timeout({ seconds: SHARP_TIMEOUT_SECONDS })
      .toBuffer({ resolveWithObject: true });
    const { width, height } = raw.info;
    let opaque = true;
    for (let i = 3; i < raw.data.length; i += 4) {
      if (raw.data[i] !== 255) {
        opaque = false;
        break;
      }
    }
    const pixels = sharp(raw.data, { raw: { width, height, channels: 4 } });
    if (opaque) {
      const jpeg = await pixels
        .removeAlpha()
        .jpeg({ quality: MASTER_JPEG_QUALITY, mozjpeg: true })
        .timeout({ seconds: SHARP_TIMEOUT_SECONDS })
        .toBuffer();
      return master(jpeg, width, height, "jpg", false);
    }
    const webp = await pixels
      .webp({ quality: MASTER_WEBP_QUALITY, alphaQuality: MASTER_WEBP_ALPHA_QUALITY, effort: 4 })
      .timeout({ seconds: SHARP_TIMEOUT_SECONDS })
      .toBuffer();
    return master(webp, width, height, "webp", true);
  } catch (error) {
    return asRejection(error);
  }
}

function master(data: Buffer, width: number, height: number, ext: "jpg" | "webp", hasAlpha: boolean): MasterImage {
  return {
    data,
    width,
    height,
    bytes: data.length,
    mime: ext === "jpg" ? "image/jpeg" : "image/webp",
    ext,
    sha256: sha256(data),
    hasAlpha,
  };
}
