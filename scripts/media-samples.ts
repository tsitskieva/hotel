import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { normalizeImage } from "@/lib/media/process";

/**
 * Образцы мастера для ручной оценки качества (C7, M2):
 *
 *   npm run media:samples                                  # демо-фото проекта → ~/Downloads/panorama-media-samples
 *   npm run media:samples -- ~/Pictures/photo.jpg ~/Pictures/hotel   # свои файлы и папки
 *   npm run media:samples -- ~/Pictures/photo.heic --out=/путь/папка
 *
 * Каждый файл проходит через тот же normalizeImage, что и загрузка в админке: поворот по EXIF,
 * перевод цвета в sRGB, уменьшение до 3200 px (без увеличения), удаление метаданных, JPEG q90 или
 * WebP с прозрачностью. Рядом с результатом (`<имя>.master.<jpg|webp>`) лежит отчёт report.txt:
 * размеры и вес до и после. Исходники не меняются. Базы, MEDIA_DIR и сервера не затрагиваются —
 * скрипт только читает указанные файлы и пишет в выходную папку.
 *
 * Чтобы оценить качество именно при уменьшении, возьмите настоящее фото с телефона или камеры
 * (4000–8000 px): демо-фото проекта не больше 1672 px, до 3200 они не доходят.
 */

const DEMO = [
  "public/images/hero.png",
  "public/images/rooms/standard/standard-main.png",
  "public/images/rooms/suite/suite-living-room.png",
  "public/images/services/spa.png",
  "public/images/about_hotel/room.png",
  "public/images/park.png",
];

const IMAGE = /\.(jpe?g|png|webp|heic|heif|avif|gif|tiff?)$/i;

function collect(inputs: string[]): string[] {
  return inputs.flatMap((input) => {
    const resolved = path.resolve(input.replace(/^~(?=$|\/)/, os.homedir()));
    if (!fs.existsSync(resolved)) throw new Error(`Нет такого файла или папки: ${input}`);
    if (fs.statSync(resolved).isDirectory()) {
      return fs
        .readdirSync(resolved)
        .filter((f) => IMAGE.test(f))
        .sort()
        .map((f) => path.join(resolved, f));
    }
    return [resolved];
  });
}

const kb = (bytes: number) => `${(bytes / 1024).toFixed(0)} КБ`;

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const outArg = args.find((a) => a.startsWith("--out="));
  const out = path.resolve((outArg?.slice(6) ?? path.join(os.homedir(), "Downloads", "panorama-media-samples")).replace(/^~(?=$|\/)/, os.homedir()));
  const files = collect(args.filter((a) => !a.startsWith("--")).length > 0 ? args.filter((a) => !a.startsWith("--")) : DEMO);
  if (files.length === 0) throw new Error("Нет файлов-изображений для обработки");
  fs.mkdirSync(out, { recursive: true });

  const lines: string[] = [];
  const sharp = (await import("sharp")).default;
  for (const file of files) {
    const base = path.basename(file).replace(/\.[^.]+$/, "");
    try {
      const input = await sharp(file).metadata().catch(() => undefined);
      const master = await normalizeImage(file);
      const target = path.join(out, `${base}.master.${master.ext}`);
      fs.writeFileSync(target, master.data);
      const before = fs.statSync(file).size;
      lines.push(
        `${path.basename(file)}: ${input?.width ?? "?"}×${input?.height ?? "?"}, ${kb(before)}  →  ${master.width}×${master.height} ${master.mime}, ${kb(master.bytes)}` +
          `${master.hasAlpha ? ", с прозрачностью" : ""}  →  ${path.basename(target)}`
      );
    } catch (error) {
      lines.push(`${path.basename(file)}: ОТКАЗ — ${(error as Error).message}`);
    }
  }
  fs.writeFileSync(path.join(out, "report.txt"), lines.join("\n") + "\n");
  console.log(`${lines.join("\n")}\n\nГотово: ${out}`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
