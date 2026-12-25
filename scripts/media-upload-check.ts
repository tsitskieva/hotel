import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";

/**
 * Загрузка, нормализация и хранение изображений (C7, M2):
 *
 *   npm run check:media-upload            # сервер next dev
 *   npm run check:media-upload -- --prod  # next build + next start (то, что работает на сервере)
 *   npm run check:media-upload -- --skip-http   # только разделы 1–5, без сервера
 *
 * 1. нормализация: ориентация EXIF, перевод Display P3 в sRGB, метаданные (EXIF, GPS, ICC) не
 *    попадают в мастер, размер до 3200 px без увеличения, формат (JPEG / WebP с настоящей
 *    прозрачностью), width / height / bytes / mime в базе совпадают с файлом на диске;
 * 2. отказы: повреждённый, обрезанный, подделанный под изображение файл, SVG, GIF, HEIC, AVIF,
 *    TIFF, анимация, пустой, пиксели и стороны сверх лимита, байты сверх лимита;
 * 3. повторная загрузка, возврат из корзины (в том числе без файла), починка повреждённого файла,
 *    одновременные загрузки одного содержимого;
 * 4. ресурсы: допуск, очередь, простой / общий срок / отмена на чтении, отмена ожидания и обработки
 *    (слоты возвращаются, только когда обработка закончилась; результат не публикуется), сбои
 *    файловой системы и базы без «половинчатого» asset, чужие .part не трогаются;
 * 5. два процесса над одной базой и папкой: одно содержимое — одна строка и один файл; загрузка
 *    против очистки M1 с настоящим удалением файлов;
 * 6. настоящий HTTP: вход, Origin, выдача /media, оптимизатор Next, localPatterns, отказы,
 *    обрыв соединения, перегрузка.
 *
 * РАБОЧАЯ БАЗА И data/media НЕ ТРОГАЮТСЯ: база и папка фото — во временной папке ОС, пути заданы до
 * импорта модулей базы; это же проверяет scripts/requireScratchDb.ts. Сервер — на свободном порту
 * в своей папке сборки (tmp/race-check/next, для --prod tmp/first-run-check/next — они уже в
 * tsconfig.json). Писем нет. Падение — код 1.
 *
 * Обязательна при правке lib/media/**, app/api/admin/media, app/media, lib/auth/sameOrigin.ts,
 * lib/db/mediaLifecycle.ts, колонок media и блока images в next.config.ts.
 */

const PROD = process.argv.includes("--prod");
/** Без сервера: разделы 1–5 (для быстрых прогонов, в том числе мутационных на копии кода) */
const SKIP_HTTP = process.argv.includes("--skip-http");
const failures: string[] = [];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function check(name: string, ok: boolean, detail = ""): void {
  console.log(`  ${ok ? "✓" : "✗"} ${name}${ok || !detail ? "" : ` — ${detail}`}`);
  if (!ok) failures.push(detail ? `${name}: ${detail}` : name);
}

const sha = (data: Buffer) => createHash("sha256").update(data).digest("hex");

// ── Рабочий процесс гонок между процессами ────────────────────────────────────────────

async function worker(role: string): Promise<void> {
  await import("./requireScratchDb");
  const { db } = await import("@/lib/db");
  const { getMediaDir } = await import("@/lib/media/mediaDir");
  const { ingestUpload, createGates } = await import("@/lib/media/upload");
  const life = await import("@/lib/db/mediaLifecycle");
  const argv = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3) ?? "";
  const file = fs.readFileSync(argv("file"));
  const rounds = Number(argv("rounds") || "1");
  const mediaDir = getMediaDir();
  const out: Record<string, number> = {};
  const add = (key: string) => (out[key] = (out[key] ?? 0) + 1);

  if (role === "uploader") {
    const gates = createGates(2, 1);
    for (let i = 0; i < rounds; i++) {
      const result = await ingestUpload(
        { body: new Blob([new Uint8Array(file)]).stream(), contentLength: String(file.length), signal: new AbortController().signal, db, mediaDir },
        { gates }
      );
      add(result.ok ? result.outcome : `error:${result.error}`);
      await sleep(2);
    }
  } else if (role === "cleaner") {
    for (let i = 0; i < rounds; i++) {
      life.markUnusedUploads(db, { now: "2020-01-01 00:00:00" });
      life.trashUnusedUploads(db, { graceSeconds: 0 });
      // Корзина и физическое удаление — разные проходы (так будет и у уборки M3): между ними загрузка успевает вернуть asset
      await sleep(25);
      for (const row of life.listTrashedMedia(db)) {
        const res = life.deleteTrashedMedia(db, row.id, (p) => fs.rmSync(path.join(mediaDir, path.basename(p)), { force: true }));
        add(res);
      }
      await sleep(1);
    }
  }
  process.stdout.write(JSON.stringify(out));
}

function runWorker(role: string, env: NodeJS.ProcessEnv, args: string[]): Promise<Record<string, number>> {
  return new Promise((resolve, reject) => {
    const child = spawn(path.join(process.cwd(), "node_modules", ".bin", "tsx"), [path.join("scripts", "media-upload-check.ts"), `--worker=${role}`, ...args], {
      env,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let out = "";
    let err = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err += d));
    child.on("close", (code) => (code === 0 ? resolve(JSON.parse(out || "{}")) : reject(new Error(`${role}: код ${code}\n${err}`))));
  });
}

// ── Фикстуры ──────────────────────────────────────────────────────────────────────────

const solid = (width: number, height: number, background: string | { r: number; g: number; b: number; alpha?: number }, channels: 3 | 4 = 3) =>
  sharp({ create: { width, height, channels, background } });

/** Фото-подобное изображение: градиент с шумом, чтобы сжатие работало по-настоящему */
async function photoLike(width: number, height: number): Promise<Buffer> {
  const noise = Buffer.alloc(width * height * 3);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 3;
      const n = (Math.sin(x / 37) + Math.cos(y / 53)) * 20 + ((x * 7 + y * 13) % 11);
      noise[i] = Math.max(0, Math.min(255, (x / width) * 255 + n));
      noise[i + 1] = Math.max(0, Math.min(255, (y / height) * 255 + n));
      noise[i + 2] = Math.max(0, Math.min(255, 128 + n * 2));
    }
  }
  return sharp(noise, { raw: { width, height, channels: 3 } }).jpeg({ quality: 92 }).toBuffer();
}

async function quadrants(width: number, height: number): Promise<ReturnType<typeof sharp>> {
  const q = (c: string) => solid(width / 2, height / 2, c).png().toBuffer();
  return solid(width, height, "#000000").composite([
    { input: await q("#ff0000"), left: 0, top: 0 },
    { input: await q("#00ff00"), left: width / 2, top: 0 },
    { input: await q("#0000ff"), left: 0, top: height / 2 },
    { input: await q("#ffff00"), left: width / 2, top: height / 2 },
  ]);
}

const pixel = async (data: Buffer, x: number, y: number): Promise<number[]> => {
  const raw = await sharp(data).raw().toBuffer({ resolveWithObject: true });
  const i = (y * raw.info.width + x) * raw.info.channels;
  return [...raw.data.subarray(i, i + raw.info.channels)];
};
const near = (a: number[], b: number[], tolerance = 12) => a.length >= b.length && b.every((v, i) => Math.abs(a[i]! - v) <= tolerance);

// ── Потоки тела ───────────────────────────────────────────────────────────────────────

interface TestBody {
  stream: ReadableStream<Uint8Array>;
  /** Источник отменили (reader.cancel) */
  cancelled: () => boolean;
  /** Сколько раз у источника запросили данные */
  pulls: () => number;
  /** Оборвать источник ошибкой, как при разрыве соединения */
  fail: () => void;
}

function bodyOf(chunks: Buffer[], options: { delayMs?: number; hangAfter?: number } = {}): TestBody {
  let index = 0;
  let pulls = 0;
  let cancelled = false;
  let controllerRef: ReadableStreamDefaultController<Uint8Array> | undefined;
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controllerRef = controller;
    },
    async pull(controller) {
      pulls++;
      if (options.hangAfter !== undefined && index >= options.hangAfter) return new Promise<void>(() => undefined);
      if (options.delayMs) await sleep(options.delayMs);
      if (cancelled) return;
      if (index >= chunks.length) controller.close();
      else controller.enqueue(new Uint8Array(chunks[index++]!));
    },
    cancel() {
      cancelled = true;
    },
  }, { highWaterMark: 0 });
  return { stream, cancelled: () => cancelled, pulls: () => pulls, fail: () => controllerRef?.error(new Error("connection reset")) };
}

const split = (data: Buffer, size: number) => {
  const parts: Buffer[] = [];
  for (let i = 0; i < data.length; i += size) parts.push(data.subarray(i, i + size));
  return parts;
};

// ── HTTP ──────────────────────────────────────────────────────────────────────────────

interface Reply {
  status: number;
  headers: http.IncomingHttpHeaders;
  body: Buffer;
}

function request(port: number, method: string, urlPath: string, options: { headers?: http.OutgoingHttpHeaders; body?: Buffer | string } = {}): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: "127.0.0.1", port, method, path: urlPath, headers: options.headers, agent: false }, (res) => {
      const parts: Buffer[] = [];
      res.on("data", (d) => parts.push(d));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(parts) }));
      res.on("error", reject);
    });
    req.on("error", reject);
    if (options.body !== undefined) req.write(options.body);
    req.end();
  });
}

const json = (reply: Reply): Record<string, unknown> => {
  try {
    return JSON.parse(reply.body.toString("utf8")) as Record<string, unknown>;
  } catch {
    return {};
  }
};

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address() as net.AddressInfo;
      probe.close(() => resolve(port));
    });
    probe.on("error", reject);
  });
}

/** Загрузка, которая начата и не закончена: держит слот допуска, пока её не оборвут */
function slowUpload(port: number, cookie: string, declared: number, first: Buffer): { destroy: () => void; closed: Promise<void> } {
  const req = http.request(
    {
      host: "127.0.0.1",
      port,
      method: "POST",
      path: "/api/admin/media",
      agent: false,
      headers: { Cookie: cookie, Origin: `http://127.0.0.1:${port}`, "Content-Length": declared, "Content-Type": "image/jpeg" },
    },
    (res) => res.resume()
  );
  const closed = new Promise<void>((resolve) => {
    req.on("close", () => resolve());
    req.on("error", () => resolve());
  });
  req.write(first);
  return { destroy: () => req.destroy(), closed };
}

// ── Основная проверка ─────────────────────────────────────────────────────────────────

async function main(): Promise<void> {
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "panorama-media-upload-"));
  const DB_FILE = path.join(workDir, "data", "hotel.db");
  const MEDIA = path.join(workDir, "data", "media");
  const workingDb = path.resolve("data", "hotel.db");
  const workingMedia = path.resolve("data", "media");
  const workingBefore = fs.existsSync(workingDb) ? sha(fs.readFileSync(workingDb)) : "нет";
  const mediaListing = () => (fs.existsSync(workingMedia) ? fs.readdirSync(workingMedia).join(",") : "нет");
  const workingMediaBefore = mediaListing();
  const tsconfigBefore = fs.readFileSync("tsconfig.json", "utf8");
  fs.mkdirSync(path.dirname(DB_FILE), { recursive: true });

  // Пути задаются ДО импорта любых модулей базы; requireScratchDb отказывает, если они вне tmp
  process.env.DATABASE_PATH = DB_FILE;
  process.env.MEDIA_DIR = MEDIA;
  await import("./requireScratchDb");
  console.log(`Папка проверки: ${workDir}\nБаза: ${DB_FILE}\nФото: ${MEDIA}`);

  const admin = { email: "media-check@example.com", password: randomBytes(12).toString("hex") };
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    DATABASE_PATH: DB_FILE,
    MEDIA_DIR: MEDIA,
    SESSION_SECRET: randomBytes(32).toString("base64"),
    ADMIN_EMAIL: admin.email,
    ADMIN_PASSWORD: admin.password,
    ADMIN_EMAIL_TO: "media-check@example.com",
    MAIL_PREVIEW_DIR: path.join(workDir, "mail"),
    SMTP_HOST: "smtp.media-check.invalid",
    SMTP_USER: "media-check",
    SMTP_PASS: "media-check",
    BOOKING_MODE: "pending",
  };
  const init = spawnSync(path.join(process.cwd(), "node_modules", ".bin", "tsx"), ["scripts/ensure-admin.ts"], { encoding: "utf-8", env });
  if (init.status !== 0) throw new Error(`инициализация базы: код ${init.status}\n${init.stderr}`);

  let server: ChildProcess | undefined;
  try {
    const { db } = await import("@/lib/db");
    const life = await import("@/lib/db/mediaLifecycle");
    const { normalizeImage, sniffFormat } = await import("@/lib/media/process");
    const { ingestUpload, createGates, mediaTempDir } = await import("@/lib/media/upload");
    const limits = await import("@/lib/media/limits");
    const mediaCount = () => (db.prepare("SELECT COUNT(*) AS n FROM media WHERE source = 'uploaded'").get() as { n: number }).n;
    const tmpFiles = () => (fs.existsSync(mediaTempDir(MEDIA)) ? fs.readdirSync(mediaTempDir(MEDIA)).filter((f) => f.endsWith(".part")) : []);
    const finalFiles = () => (fs.existsSync(MEDIA) ? fs.readdirSync(MEDIA).filter((f) => /^[0-9a-f]{64}\.(jpg|webp)$/.test(f)) : []);
    const rowOf = (id: number) => db.prepare("SELECT * FROM media WHERE id = ?").get(id) as Record<string, unknown> | undefined;
    const upload = (data: Buffer, opts: Parameters<typeof ingestUpload>[1] = {}, signal = new AbortController().signal) =>
      ingestUpload({ body: new Blob([new Uint8Array(data)]).stream(), contentLength: String(data.length), signal, db, mediaDir: MEDIA }, opts);

    // ── 0. Фикстуры ──
    const fx: Record<string, Buffer> = {};
    const exifGps = { IFD0: { Make: "TestCam", Model: "X1" }, IFD3: { GPSLatitudeRef: "N", GPSLatitude: "55/1 45/1 0/1", GPSLongitudeRef: "E", GPSLongitude: "37/1 37/1 0/1" } };
    fx.orientation6 = await sharp(await (await quadrants(4000, 2400)).withMetadata({ orientation: 6 }).jpeg({ quality: 95 }).toBuffer()).withExif(exifGps).jpeg({ quality: 95 }).toBuffer();
    fx.p3 = await solid(1200, 800, { r: 255, g: 0, b: 0 }).withIccProfile("p3").withExif(exifGps).jpeg({ quality: 95 }).toBuffer();
    fx.small = await photoLike(800, 600);
    fx.big = await photoLike(6000, 4000);
    fx.alphaHalf = await solid(1200, 800, { r: 10, g: 120, b: 200, alpha: 0 }, 4)
      .composite([{ input: await solid(600, 400, { r: 200, g: 30, b: 30, alpha: 1 }, 4).png().toBuffer(), left: 300, top: 200 }])
      .png()
      .toBuffer();
    fx.alphaOpaque = await solid(1000, 700, { r: 30, g: 140, b: 90, alpha: 1 }, 4).png().toBuffer();
    fx.webp = await sharp(await photoLike(2000, 1000)).webp({ quality: 85 }).toBuffer();
    fx.pngNamedJpg = await sharp(await photoLike(900, 600)).png().toBuffer();
    fx.exact3200 = await solid(3200, 1000, "#336699").jpeg().toBuffer();
    fx.just3201 = await solid(3201, 100, "#336699").png().toBuffer();
    fx.cmyk = await sharp(await photoLike(800, 500)).toColourspace("cmyk").jpeg({ quality: 90 }).toBuffer();
    fx.gray = await sharp(await photoLike(700, 500)).greyscale().png().toBuffer();
    fx.truncated = fx.big.subarray(0, Math.floor(fx.big.length * 0.6));
    fx.garbage = randomBytes(5000);
    fx.text = Buffer.from("Это не изображение. Просто текст.\n".repeat(40));
    fx.svgAsPng = Buffer.from('<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><script>alert(1)</script></svg>');
    fx.gif = await sharp(await photoLike(100, 100)).gif().toBuffer();
    fx.heic = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from("ftypheic"), Buffer.from([0, 0, 0, 0]), Buffer.from("mif1heic"), randomBytes(2000)]);
    fx.avif = await sharp(await photoLike(200, 200)).avif().toBuffer();
    fx.tiff = await sharp(await photoLike(200, 200)).tiff().toBuffer();
    fx.pdf = Buffer.concat([Buffer.from("%PDF-1.4\n"), randomBytes(3000)]);
    const frame = (c: string) => solid(60, 60, c).png().toBuffer();
    fx.animated = await sharp([await frame("#ff0000"), await frame("#0000ff")], { join: { animated: true } }).webp({ delay: [100, 100], loop: 0 }).toBuffer();
    fx.manyPixels = await solid(8000, 7500, "#808080").png({ compressionLevel: 9 }).toBuffer();
    fx.longSide = await solid(12001, 8, "#808080").png().toBuffer();

    // ── 1. Нормализация ──
    console.log("\n1. Нормализация (lib/media/process.ts):");
    const dir1 = path.join(workDir, "normalize");
    fs.mkdirSync(dir1);
    const run = async (name: string) => {
      const file = path.join(dir1, name);
      fs.writeFileSync(file, fx[name]!);
      return normalizeImage(file);
    };
    const meta = async (m: { data: Buffer }) => sharp(m.data).metadata();
    const inputMeta = await sharp(fx.orientation6).metadata();
    check("фикстура: у исходника есть EXIF (с GPS) и ориентация 6", Boolean(inputMeta.exif) && inputMeta.orientation === 6);
    const o6 = await run("orientation6");
    const o6m = await meta(o6);
    check(`ориентация применена: 4000×2400 (EXIF 6) → ${o6.width}×${o6.height}, длинная сторона 3200`, o6.width === 1920 && o6.height === 3200 && o6m.orientation === undefined);
    const corners = [await pixel(o6.data, 5, 5), await pixel(o6.data, o6.width - 6, 5), await pixel(o6.data, 5, o6.height - 6), await pixel(o6.data, o6.width - 6, o6.height - 6)];
    check(
      "повёрнуто правильно: углы TL/TR/BL/BR — синий/красный/жёлтый/зелёный",
      near(corners[0]!, [0, 0, 255]) && near(corners[1]!, [255, 0, 0]) && near(corners[2]!, [255, 255, 0]) && near(corners[3]!, [0, 255, 0]),
      JSON.stringify(corners)
    );
    check("в мастере нет EXIF (GPS, камера), XMP и ICC", !o6m.exif && !o6m.xmp && !o6m.icc, JSON.stringify({ exif: !!o6m.exif, xmp: !!o6m.xmp, icc: !!o6m.icc }));
    check("формат и расширение: JPEG / image/jpeg / jpg", o6m.format === "jpeg" && o6.mime === "image/jpeg" && o6.ext === "jpg");
    check("bytes и sha256 описывают байты мастера", o6.bytes === o6.data.length && o6.sha256 === sha(o6.data) && /^[0-9a-f]{64}$/.test(o6.sha256));
    check("width/height — реальные размеры мастера", o6m.width === o6.width && o6m.height === o6.height);

    const p3 = await run("p3");
    const p3In = await sharp(fx.p3).metadata();
    const p3Px = await pixel(p3.data, 600, 400);
    check("фикстура: исходник с профилем Display P3 и EXIF", Boolean(p3In.icc) && Boolean(p3In.exif));
    check("цвет переведён в sRGB: красный (255,0,0) остался красным, а не числами P3", near(p3Px, [255, 0, 0], 10), JSON.stringify(p3Px));
    const p3m = await meta(p3);
    check("мастер из P3: нет ICC, EXIF, GPS", !p3m.icc && !p3m.exif);

    const small = await run("small");
    check(`маленький источник не увеличивается: 800×600 → ${small.width}×${small.height}`, small.width === 800 && small.height === 600);
    const big = await run("big");
    check(`большой 6000×4000 → ${big.width}×${big.height}, пропорции сохранены`, big.width === 3200 && big.height === 2133, `${big.width}×${big.height}`);
    check(`мастер 3200 px весит разумно (${(big.bytes / 1024).toFixed(0)} КБ при исходнике ${(fx.big.length / 1024).toFixed(0)} КБ)`, big.bytes < fx.big.length * 1.2 && big.bytes < 8_000_000);
    const exact = await run("exact3200");
    check("ровно 3200 px по длинной стороне — без изменений размера", exact.width === 3200 && exact.height === 1000);
    const just = await run("just3201");
    check(`3201×100 → ${just.width}×${just.height}`, just.width === 3200 && just.height >= 99 && just.height <= 100);

    const half = await run("alphaHalf");
    const halfm = await meta(half);
    check("настоящая прозрачность → WebP с альфой", half.ext === "webp" && half.mime === "image/webp" && half.hasAlpha && halfm.format === "webp" && halfm.hasAlpha === true);
    check("альфа сохранена: угол прозрачный, центр непрозрачный", (await pixel(half.data, 5, 5))[3] === 0 && (await pixel(half.data, 600, 400))[3] === 255);
    const opaque = await run("alphaOpaque");
    check("PNG с альфа-каналом, но без прозрачных пикселей → JPEG без альфы", opaque.ext === "jpg" && !opaque.hasAlpha && (await meta(opaque)).hasAlpha === false);
    const webp = await run("webp");
    check("WebP без прозрачности → JPEG", webp.ext === "jpg" && (await meta(webp)).format === "jpeg");
    const disguised = await run("pngNamedJpg");
    check("формат определяет содержимое, а не имя: PNG под именем .jpg обработан", disguised.ext === "jpg");
    const cmyk = await run("cmyk");
    const cmykm = await meta(cmyk);
    check("CMYK JPEG переведён в sRGB", cmykm.space === "srgb" && cmykm.channels === 3, JSON.stringify({ space: cmykm.space, channels: cmykm.channels }));
    const gray = await run("gray");
    check("серый PNG обработан", gray.width === 700 && gray.height === 500);
    check("sniffFormat различает форматы по сигнатуре", sniffFormat(fx.heic) === "heic" && sniffFormat(fx.avif) === "avif" && sniffFormat(fx.gif) === "gif" && sniffFormat(fx.svgAsPng) === "svg" && sniffFormat(fx.tiff) === "tiff" && sniffFormat(fx.small) === "jpeg" && sniffFormat(fx.webp) === "webp" && sniffFormat(fx.text) === "unknown");

    console.log("\n2. Отказы (lib/media/process.ts):");
    const expectCode = async (name: string, code: string, textHas?: string) => {
      const file = path.join(dir1, name);
      fs.writeFileSync(file, fx[name]!);
      let got = "";
      let message = "";
      try {
        await normalizeImage(file);
      } catch (e) {
        got = (e as { code?: string }).code ?? `exception:${(e as Error).message}`;
        message = (e as Error).message;
      }
      check(`${name} → ${code}`, got === code && (!textHas || message.includes(textHas)), `получено: ${got} ${message.slice(0, 80)}`);
    };
    await expectCode("heic", "heic_unsupported", "JPEG");
    await expectCode("avif", "unsupported_format");
    await expectCode("gif", "unsupported_format");
    await expectCode("tiff", "unsupported_format");
    await expectCode("svgAsPng", "unsupported_format");
    await expectCode("pdf", "unsupported_format");
    await expectCode("text", "unsupported_format");
    await expectCode("animated", "animated_unsupported");
    await expectCode("truncated", "invalid_image");
    await expectCode("manyPixels", "too_many_pixels");
    await expectCode("longSide", "too_large_side");
    fx.jpegHeaderGarbage = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), randomBytes(4000)]);
    await expectCode("jpegHeaderGarbage", "invalid_image");
    fx.pngHeaderGarbage = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), randomBytes(4000)]);
    await expectCode("pngHeaderGarbage", "invalid_image");
    fx.empty = Buffer.alloc(0);
    await expectCode("empty", "unsupported_format");
    let missing = "";
    try {
      await normalizeImage(path.join(dir1, "нет-такого-файла.jpg"));
    } catch (e) {
      missing = (e as { code?: string }).code ?? "";
    }
    check("нет файла — это ошибка файловой системы (ENOENT), а не «плохое изображение»", missing === "ENOENT", missing);

    // ── 3. Приём: файл + строка ──
    console.log("\n3. Приём, повтор, возврат из корзины (lib/media/upload.ts, временная база):");
    const gates = createGates(2, 1);
    const opts = { gates };
    const first = await upload(fx.orientation6, opts);
    check("загрузка принята: created", first.ok && first.outcome === "created", JSON.stringify(first));
    if (!first.ok) throw new Error("дальше без первой загрузки нельзя");
    const finalPath = path.join(MEDIA, path.basename(first.media.path));
    const onDisk = fs.readFileSync(finalPath);
    check("адрес = /media/<sha256 мастера>.jpg, имя файла совпадает с хэшем его содержимого", first.media.path === `/media/${sha(onDisk)}.jpg`);
    const row = rowOf(first.media.id)!;
    const diskMeta = await sharp(onDisk).metadata();
    check(
      "width/height/bytes/mime в базе = файл на диске",
      row.width === diskMeta.width && row.height === diskMeta.height && row.bytes === onDisk.length && row.mime === "image/jpeg" && row.source === "uploaded" && row.path === first.media.path,
      JSON.stringify(row)
    );
    check("ждёт привязки (orphaned_at), не в корзине", row.orphaned_at !== null && row.trashed_at === null);
    check("временных файлов не осталось", tmpFiles().length === 0, tmpFiles().join(", "));
    check("ответ описывает мастер", first.media.width === 1920 && first.media.height === 3200 && first.media.bytes === onDisk.length);

    const inode = fs.statSync(finalPath).ino;
    const again = await upload(fx.orientation6, opts);
    check("тот же файл ещё раз: existing, одна строка, тот же адрес и id", again.ok && again.outcome === "existing" && again.media.id === first.media.id && mediaCount() === 1);
    check("повтор не переписывает файл", fs.statSync(finalPath).ino === inode && finalFiles().length === 1);

    const other = await upload(fx.small, opts);
    check("другое содержимое → другая строка и файл", other.ok && other.outcome === "created" && other.media.id !== first.media.id && mediaCount() === 2 && finalFiles().length === 2);

    // Корзина: помечена, выведена, загружена снова
    life.markUnusedUploads(db, { now: "2020-01-01 00:00:00" });
    const trashed = life.trashUnusedUploads(db, { graceSeconds: 0 });
    check("обе загрузки выведены в корзину (M1)", trashed.length === 2 && rowOf(first.media.id)!.trashed_at !== null);
    const revived = await upload(fx.orientation6, opts);
    check("загрузка того же содержимого оживляет asset: revived, та же строка", revived.ok && revived.outcome === "revived" && revived.media.id === first.media.id && rowOf(first.media.id)!.trashed_at === null);
    check("после оживления asset снова ждёт привязки", rowOf(first.media.id)!.orphaned_at !== null);
    const svc = (db.prepare("SELECT id FROM services LIMIT 1").get() as { id: string }).id;
    db.prepare("INSERT INTO service_media (service_id, media_id, sort_order) VALUES (?, ?, 77)").run(svc, first.media.id);
    check("оживлённый asset привязывается", rowOf(first.media.id)!.orphaned_at === null);
    db.prepare("DELETE FROM service_media WHERE service_id = ? AND media_id = ?").run(svc, first.media.id);

    // Корзина без файла: строка осталась, файл удалён (сбой между шагами очистки) — загрузка возвращает файл
    life.markUnusedUploads(db, { now: "2020-01-01 00:00:00" });
    life.trashUnusedUploads(db, { graceSeconds: 0 });
    fs.rmSync(finalPath);
    const refilled = await upload(fx.orientation6, opts);
    check("trashed-строка без файла: загрузка возвращает и файл, и строку", refilled.ok && refilled.outcome === "revived" && fs.existsSync(finalPath) && sha(fs.readFileSync(finalPath)) === path.basename(finalPath).slice(0, 64));

    // Повреждённый файл на месте
    fs.writeFileSync(finalPath, "испорчено");
    const repaired = await upload(fx.orientation6, opts);
    check("повреждённый файл с этим именем заменён правильным, строка та же", repaired.ok && repaired.outcome === "existing" && sha(fs.readFileSync(finalPath)) === path.basename(finalPath).slice(0, 64));

    // Каталог на месте файла
    const dirName = path.join(MEDIA, `${"a".repeat(64)}.jpg`);
    fs.mkdirSync(dirName);
    fs.rmdirSync(dirName);

    // Одновременные загрузки одного и того же
    const before = mediaCount();
    const concurrent = await Promise.all([upload(fx.alphaHalf, { gates: createGates(4, 1) }), upload(fx.alphaHalf, { gates: createGates(4, 1) }), upload(fx.alphaHalf, { gates: createGates(4, 1) })]);
    const outcomes = concurrent.map((r) => (r.ok ? r.outcome : r.error)).sort();
    check(
      "три одновременные загрузки одного файла: одна создала, остальные existing, одна строка и один файл",
      outcomes.join() === "created,existing,existing" && mediaCount() === before + 1 && finalFiles().filter((f) => f.endsWith(".webp")).length === 1,
      outcomes.join()
    );
    check("WebP с альфой принят и записан как .webp", concurrent.every((r) => r.ok && r.media.path.endsWith(".webp") && r.media.mime === "image/webp"));
    check("после всех приёмов временных файлов нет", tmpFiles().length === 0, tmpFiles().join(", "));

    // Отказ файла: ничего не записано
    const rowsBefore = mediaCount();
    const filesBefore = finalFiles().length;
    const wide = { gates: createGates(8, 1) };
    const refusals = await Promise.all([upload(fx.heic, wide), upload(fx.truncated, wide), upload(fx.svgAsPng, wide), upload(fx.animated, wide), upload(fx.manyPixels, wide)]);
    check(
      "отказы файла (HEIC, обрезанный, SVG, анимация, пиксели): статусы 415/422, ничего не записано",
      refusals.map((r) => (r.ok ? "ok" : r.status)).join() === "415,422,415,415,422" && mediaCount() === rowsBefore && finalFiles().length === filesBefore && tmpFiles().length === 0,
      refusals.map((r) => (r.ok ? "ok" : `${r.error}/${r.status}`)).join()
    );
    const heic = refusals[0]!;
    check("HEIC: подсказка загрузить JPEG", !heic.ok && heic.error === "heic_unsupported" && /JPEG/.test(heic.message));
    check("слоты свободны после отказов", gates.admission.active === 0 && gates.processing.active === 0);

    // ── 4. Ресурсы и ошибки ──
    console.log("\n4. Допуск, очередь, чтение тела, отмена, сбои:");
    const jpegSmall = fx.small;
    const g = () => createGates(2, 1);
    const hold = () => {
      let release!: () => void;
      const gate = new Promise<void>((r) => (release = r));
      return { gate, release };
    };
    const slowProcess = (h: { gate: Promise<void> }) => async (file: string) => {
      await h.gate;
      return normalizeImage(file);
    };

    // Допуск: два держат, третий сразу «занято», тело третьего не читается
    {
      const gs = g();
      const h = hold();
      const slow = { gates: gs, deps: { processImage: slowProcess(h) } };
      const a = upload(await photoLike(500, 400), slow);
      const b = upload(await photoLike(501, 400), slow);
      await sleep(150);
      const body3 = bodyOf([jpegSmall]);
      const third = await ingestUpload({ body: body3.stream, contentLength: String(jpegSmall.length), signal: new AbortController().signal, db, mediaDir: MEDIA }, { gates: gs });
      check("третья загрузка при двух занятых слотах допуска: сразу 503 busy", !third.ok && third.error === "busy" && third.status === 503);
      check("тело отказанной загрузки не читалось", body3.pulls() === 0);
      check("слоты заняты двумя: допуск 2, обработка 1", gs.admission.active === 2 && gs.processing.active === 1 && gs.processing.waiting === 1, `${gs.admission.active}/${gs.processing.active}/${gs.processing.waiting}`);
      h.release();
      const done = await Promise.all([a, b]);
      check("после освобождения обе загрузки завершились, слоты свободны", done.every((r) => r.ok) && gs.admission.active === 0 && gs.processing.active === 0);
    }

    // Ожидание слота обработки ограничено
    {
      const gs = g();
      const h = hold();
      const a = upload(await photoLike(520, 400), { gates: gs, deps: { processImage: slowProcess(h) } });
      await sleep(100);
      const t0 = Date.now();
      const b = await upload(jpegSmall, { gates: gs, limits: { queueWaitMs: 200 } });
      check(`ожидание слота обработки истекло: 503 queue_timeout (${Date.now() - t0} мс)`, !b.ok && b.error === "queue_timeout" && b.status === 503 && Date.now() - t0 < 2000);
      check("у отказавшего допуск возвращён, временный файл убран", gs.admission.active === 1 && tmpFiles().length === 1);
      h.release();
      await a;
      check("слоты свободны", gs.admission.active === 0 && gs.processing.active === 0 && tmpFiles().length === 0);
    }

    // Отмена ожидания слота
    {
      const gs = g();
      const h = hold();
      const a = upload(await photoLike(530, 400), { gates: gs, deps: { processImage: slowProcess(h) } });
      await sleep(100);
      const ac = new AbortController();
      const b = upload(jpegSmall, { gates: gs }, ac.signal);
      await sleep(100);
      const t0 = Date.now();
      ac.abort();
      const bRes = await b;
      check(`клиент ушёл из очереди: client_aborted сразу (${Date.now() - t0} мс), допуск возвращён`, !bRes.ok && bRes.error === "client_aborted" && Date.now() - t0 < 500 && gs.admission.active === 1 && gs.processing.waiting === 0);
      h.release();
      await a;
      check("слоты свободны, временных файлов нет", gs.admission.active === 0 && gs.processing.active === 0 && tmpFiles().length === 0);
    }

    // Отмена во время обработки: ответ сразу, слоты — когда обработка действительно закончилась, результат не публикуется
    {
      const gs = g();
      const h = hold();
      const rows = mediaCount();
      const files = finalFiles().length;
      const ac = new AbortController();
      const data = await photoLike(540, 400);
      const p = upload(data, { gates: gs, deps: { processImage: slowProcess(h) } }, ac.signal);
      await sleep(150);
      check("обработка идёт: оба слота заняты, временный файл есть", gs.admission.active === 1 && gs.processing.active === 1 && tmpFiles().length === 1);
      const t0 = Date.now();
      ac.abort();
      const res = await p;
      check(`клиент ушёл во время обработки: client_aborted сразу (${Date.now() - t0} мс)`, !res.ok && res.error === "client_aborted" && Date.now() - t0 < 500);
      check("слоты НЕ освобождены, пока обработка не закончилась; временный файл ещё нужен ей", gs.admission.active === 1 && gs.processing.active === 1 && tmpFiles().length === 1);
      h.release();
      for (let i = 0; i < 100 && (gs.processing.active > 0 || tmpFiles().length > 0); i++) await sleep(50);
      check("обработка закончилась: слоты возвращены, временный файл удалён", gs.admission.active === 0 && gs.processing.active === 0 && tmpFiles().length === 0);
      check("результат не опубликован: ни строки, ни файла", mediaCount() === rows && finalFiles().length === files);
    }

    // Отказ обработки и непредвиденная ошибка
    {
      const gs = g();
      const boom = await upload(jpegSmall, { gates: gs, deps: { processImage: async () => Promise.reject(new Error("внезапная ошибка")) } });
      check("непредвиденная ошибка обработки: 500 storage_error, слоты возвращены", !boom.ok && boom.status === 500 && gs.admission.active === 0 && gs.processing.active === 0 && tmpFiles().length === 0);
    }

    // Чтение тела: простой, общий срок, обрыв, отмена, лимиты
    {
      const gs = g();
      const idle = bodyOf([jpegSmall.subarray(0, 1000)], { hangAfter: 1 });
      const t0 = Date.now();
      const r1 = await ingestUpload({ body: idle.stream, contentLength: null, signal: new AbortController().signal, db, mediaDir: MEDIA }, { gates: gs, limits: { readIdleMs: 200 } });
      check(`клиент замолчал: 408 upload_timeout через простой (${Date.now() - t0} мс)`, !r1.ok && r1.error === "upload_timeout" && r1.status === 408 && Date.now() - t0 < 3000);
      await sleep(20);
      check("источник отменён, временный файл удалён, допуск возвращён", idle.cancelled() && tmpFiles().length === 0 && gs.admission.active === 0);

      const drip = bodyOf(split(jpegSmall, 500), { delayMs: 80 });
      const t1 = Date.now();
      const r2 = await ingestUpload({ body: drip.stream, contentLength: null, signal: new AbortController().signal, db, mediaDir: MEDIA }, { gates: gs, limits: { readIdleMs: 2000, readTotalMs: 400 } });
      check(`медленная загрузка дольше общего срока: upload_timeout (${Date.now() - t1} мс), хотя простоя нет`, !r2.ok && r2.error === "upload_timeout" && Date.now() - t1 < 3000 && tmpFiles().length === 0);

      const ac = new AbortController();
      const live = bodyOf(split(jpegSmall, 500), { delayMs: 60 });
      const p = ingestUpload({ body: live.stream, contentLength: null, signal: ac.signal, db, mediaDir: MEDIA }, { gates: gs });
      await sleep(150);
      check("во время чтения есть временный файл", tmpFiles().length === 1);
      ac.abort();
      const r3 = await p;
      check("клиент ушёл во время чтения: client_aborted, источник отменён, временный файл удалён, допуск возвращён", !r3.ok && r3.error === "client_aborted" && live.cancelled() && tmpFiles().length === 0 && gs.admission.active === 0);

      const broken = bodyOf(split(jpegSmall, 500), { delayMs: 40 });
      const p4 = ingestUpload({ body: broken.stream, contentLength: null, signal: new AbortController().signal, db, mediaDir: MEDIA }, { gates: gs });
      await sleep(120);
      broken.fail();
      const r4 = await p4;
      check("обрыв потока ошибкой: client_aborted, временный файл удалён", !r4.ok && r4.error === "client_aborted" && tmpFiles().length === 0 && gs.admission.active === 0);

      const tiny = { maxBytes: 1000 };
      const over = bodyOf(split(Buffer.alloc(3000, 1), 400));
      const r5 = await ingestUpload({ body: over.stream, contentLength: null, signal: new AbortController().signal, db, mediaDir: MEDIA }, { gates: gs, limits: tiny });
      check("файл сверх лимита без Content-Length (chunked): 413 too_large, чтение остановлено", !r5.ok && r5.error === "too_large" && r5.status === 413 && over.cancelled() && tmpFiles().length === 0);
      const declaredBig = bodyOf([jpegSmall]);
      const r6 = await ingestUpload({ body: declaredBig.stream, contentLength: String(limits.MAX_UPLOAD_BYTES + 1), signal: new AbortController().signal, db, mediaDir: MEDIA }, { gates: gs });
      check("Content-Length больше лимита: 413 без чтения тела", !r6.ok && r6.error === "too_large" && declaredBig.pulls() === 0);
      const lying = bodyOf([Buffer.alloc(3000, 2)]);
      const r7 = await ingestUpload({ body: lying.stream, contentLength: "100", signal: new AbortController().signal, db, mediaDir: MEDIA }, { gates: gs, limits: { maxBytes: 1_000_000 } });
      check("Content-Length меньше фактического тела: отказ length_mismatch", !r7.ok && r7.error === "length_mismatch" && tmpFiles().length === 0);
      const lying2 = await ingestUpload({ body: bodyOf([Buffer.alloc(50, 3)]).stream, contentLength: "5000", signal: new AbortController().signal, db, mediaDir: MEDIA }, { gates: gs });
      check("Content-Length больше фактического тела: отказ length_mismatch", !lying2.ok && lying2.error === "length_mismatch");
      const odd = await Promise.all(["abc", "-5", "1e3", " ", "12 34"].map((v) => ingestUpload({ body: bodyOf([jpegSmall]).stream, contentLength: v, signal: new AbortController().signal, db, mediaDir: MEDIA }, { gates: gs })));
      check("неверный Content-Length (abc, -5, 1e3, пусто, 12 34): 400 bad_length", odd.every((r) => !r.ok && r.error === "bad_length" && r.status === 400), odd.map((r) => (r.ok ? "ok" : r.error)).join());
      const zero = await ingestUpload({ body: bodyOf([]).stream, contentLength: "0", signal: new AbortController().signal, db, mediaDir: MEDIA }, { gates: gs });
      const nobody = await ingestUpload({ body: null, contentLength: null, signal: new AbortController().signal, db, mediaDir: MEDIA }, { gates: gs });
      const emptyStream = await ingestUpload({ body: bodyOf([]).stream, contentLength: null, signal: new AbortController().signal, db, mediaDir: MEDIA }, { gates: gs });
      check("пустое тело (длина 0, нет тела, пустой поток): 400 empty", [zero, nobody, emptyStream].every((r) => !r.ok && r.error === "empty"));
      const real = await upload(Buffer.alloc(limits.MAX_UPLOAD_BYTES + 1, 5), { gates: gs });
      check(`настоящий лимит ${limits.MAX_UPLOAD_BYTES / 1024 / 1024} МБ: файл на байт больше отклонён`, !real.ok && real.error === "too_large");
      check("слоты свободны после всех отказов чтения", gs.admission.active === 0 && gs.processing.active === 0 && tmpFiles().length === 0);
    }

    // Сбои файловой системы и базы
    {
      const gs = g();
      const foreign = path.join(mediaTempDir(MEDIA), `${process.pid + 1}-чужая-загрузка.part`);
      fs.mkdirSync(mediaTempDir(MEDIA), { recursive: true });
      fs.writeFileSync(foreign, "файл активной операции другого процесса");
      const rows0 = mediaCount();
      const files0 = finalFiles().length;
      const ownTmp = () => tmpFiles().filter((f) => f !== path.basename(foreign));

      // Нельзя записать в .tmp
      fs.chmodSync(mediaTempDir(MEDIA), 0o555);
      const noTmp = await upload(await photoLike(610, 400), { gates: gs });
      fs.chmodSync(mediaTempDir(MEDIA), 0o755);
      check("нельзя писать во временную папку: 500 storage_error, ничего не опубликовано, слоты возвращены", !noTmp.ok && noTmp.error === "storage_error" && mediaCount() === rows0 && finalFiles().length === files0 && gs.admission.active === 0);

      // Нельзя положить файл на итоговое место
      fs.chmodSync(MEDIA, 0o555);
      const noFinal = await upload(await photoLike(620, 400), { gates: gs });
      fs.chmodSync(MEDIA, 0o755);
      check("нельзя положить файл в MEDIA_DIR: 500, нет строки, нет файла, выходной временный файл убран", !noFinal.ok && noFinal.error === "storage_error" && mediaCount() === rows0 && finalFiles().length === files0 && ownTmp().length === 0);

      // База отказала после того, как файл положен
      db.exec("CREATE TABLE IF NOT EXISTS fail_flag (x INTEGER); INSERT INTO fail_flag VALUES (1);");
      db.exec("CREATE TRIGGER IF NOT EXISTS trg_check_fail BEFORE INSERT ON media WHEN EXISTS (SELECT 1 FROM fail_flag) BEGIN SELECT RAISE(ABORT, 'forced'); END;");
      const failing = await photoLike(630, 400);
      const dbFail = await upload(failing, { gates: gs });
      check("база отказала на записи строки: 500, нет строки, положенный файл убран (под той же блокировкой)", !dbFail.ok && dbFail.error === "storage_error" && mediaCount() === rows0 && finalFiles().length === files0 && ownTmp().length === 0);
      db.exec("DELETE FROM fail_flag");
      const retried = await upload(failing, { gates: gs });
      check("после починки та же загрузка проходит: created", retried.ok && retried.outcome === "created");

      // Файл уже лежал (строки нет), база отказала: чужой файл не удаляется
      const lone = await photoLike(640, 400);
      const loneFirst = await upload(lone, { gates: gs });
      if (loneFirst.ok) {
        const lonePath = path.join(MEDIA, path.basename(loneFirst.media.path));
        db.prepare("DELETE FROM media WHERE id = ?").run(loneFirst.media.id);
        db.exec("INSERT INTO fail_flag VALUES (1)");
        const loneFail = await upload(lone, { gates: gs });
        db.exec("DELETE FROM fail_flag");
        check("файл лежал до загрузки, база отказала: файл не тронут", !loneFail.ok && fs.existsSync(lonePath) && sha(fs.readFileSync(lonePath)) === path.basename(lonePath).slice(0, 64));
        fs.rmSync(lonePath, { force: true });
      }
      db.exec("DROP TRIGGER trg_check_fail; DROP TABLE fail_flag;");

      check("чужой .part (другой процесс) не тронут ни одной из операций", fs.existsSync(foreign));
      fs.rmSync(foreign);
    }

    // ── 5. Два процесса ──
    console.log("\n5. Два процесса над одной базой и папкой:");
    {
      const fileA = path.join(workDir, "same-a.jpg");
      fs.writeFileSync(fileA, await photoLike(700, 500));
      const results = await Promise.all([0, 1, 2].map(() => runWorker("uploader", env, [`--file=${fileA}`, "--rounds=1"])));
      const created = results.reduce((n, r) => n + (r.created ?? 0), 0);
      const existing = results.reduce((n, r) => n + (r.existing ?? 0), 0);
      const errors = results.flatMap((r) => Object.keys(r).filter((k) => k.startsWith("error")));
      const master = await normalizeImage(fileA);
      const rows = db.prepare("SELECT COUNT(*) AS n FROM media WHERE path = ?").get(`/media/${master.sha256}.jpg`) as { n: number };
      check(
        `три процесса грузят одно содержимое: created ${created}, existing ${existing}, одна строка, один целый файл`,
        errors.length === 0 && created === 1 && existing === 2 && rows.n === 1 && sha(fs.readFileSync(path.join(MEDIA, `${master.sha256}.jpg`))) === master.sha256,
        JSON.stringify(results)
      );

      // Загрузка против очистки M1 с настоящим удалением файлов
      const fileB = path.join(workDir, "same-b.jpg");
      fs.writeFileSync(fileB, await photoLike(710, 500));
      const [up, clean] = await Promise.all([runWorker("uploader", env, [`--file=${fileB}`, "--rounds=80"]), runWorker("cleaner", env, [`--file=${fileB}`, "--rounds=150"])]);
      const masterB = await normalizeImage(fileB);
      const rowB = db.prepare("SELECT id, trashed_at FROM media WHERE path = ?").get(`/media/${masterB.sha256}.jpg`) as { id: number; trashed_at: string | null } | undefined;
      const fileOk = fs.existsSync(path.join(MEDIA, `${masterB.sha256}.jpg`)) && sha(fs.readFileSync(path.join(MEDIA, `${masterB.sha256}.jpg`))) === masterB.sha256;
      const upErrors = Object.keys(up).filter((k) => k.startsWith("error"));
      check(
        `загрузки (80) против очистки (150 проходов): ошибок загрузки нет, удалений ${clean.deleted ?? 0}, оживлений ${up.revived ?? 0}`,
        upErrors.length === 0 && (clean.deleted ?? 0) > 0 && (up.revived ?? 0) > 0,
        JSON.stringify({ up, clean })
      );
      check("итог гонки согласован: строка в обороте ⇒ файл на месте и целый; строки нет ⇒ файла нет", rowB ? rowB.trashed_at !== null || fileOk : !fs.existsSync(path.join(MEDIA, `${masterB.sha256}.jpg`)), JSON.stringify({ rowB, fileOk }));
      // Последняя загрузка после гонки всегда оставляет рабочий asset
      const finalUp = await upload(fs.readFileSync(fileB), { gates: createGates(2, 1) });
      check("загрузка после гонки: asset в обороте, файл цел", finalUp.ok && fs.existsSync(path.join(MEDIA, path.basename(finalUp.media.path))) && rowOf(finalUp.media.id)!.trashed_at === null);
      const orphanFiles = finalFiles().filter((f) => !db.prepare("SELECT 1 FROM media WHERE path = ?").get(`/media/${f}`));
      check("после гонки нет файлов без строки", orphanFiles.length === 0, orphanFiles.join(", "));
    }

    // ── 6. HTTP ──
    http: {
    if (SKIP_HTTP) break http;
    console.log(`\n6. Настоящий HTTP (${PROD ? "next build + next start" : "next dev"}):`);
    const port = await freePort();
    const distDir = path.join("tmp", PROD ? "first-run-check" : "race-check", "next");
    const serverEnv: NodeJS.ProcessEnv = { ...env, PUBLIC_SITE_URL: `http://127.0.0.1:${port}`, PANORAMA_CHECK_DIST_DIR: distDir, ...(PROD ? { NODE_ENV: "production" } : {}) };
    delete serverEnv.NODE_OPTIONS;
    const bin = path.join(process.cwd(), "node_modules", ".bin", "next");
    if (PROD) {
      const build = spawnSync(bin, ["build"], { env: serverEnv, encoding: "utf-8", maxBuffer: 64 * 1024 * 1024 });
      check("next build без ошибок", build.status === 0, `${build.stdout?.slice(-1500)}\n${build.stderr?.slice(-1500)}`);
      if (build.status !== 0) throw new Error("сборка не прошла");
    }
    let serverLog = "";
    server = spawn(bin, [PROD ? "start" : "dev", "-p", String(port), "-H", "127.0.0.1"], { env: serverEnv, detached: true });
    server.stdout?.on("data", (d) => (serverLog += d));
    server.stderr?.on("data", (d) => (serverLog += d));
    const deadline = Date.now() + 120_000;
    let up = false;
    while (Date.now() < deadline && server.exitCode === null && !up) {
      up = /Ready in/.test(serverLog) && (await request(port, "GET", "/robots.txt").then((r) => r.status === 200, () => false));
      if (!up) await sleep(500);
    }
    if (!up) throw new Error(`сервер не поднялся\n${serverLog.slice(-2000)}`);

    const origin = `http://127.0.0.1:${port}`;
    const login = await request(port, "POST", "/api/admin/auth/login", { headers: { "Content-Type": "application/json", Origin: origin }, body: JSON.stringify(admin) });
    const cookie = String(login.headers["set-cookie"] ?? "").split(";")[0] ?? "";
    check("вход в админку выполнен", login.status === 200 && cookie.startsWith("admin_session="), String(login.status));
    const post = (data: Buffer | string, headers: http.OutgoingHttpHeaders = {}) =>
      request(port, "POST", "/api/admin/media", { headers: { "Content-Length": Buffer.byteLength(data), "Content-Type": "image/jpeg", ...headers }, body: data });
    const authed = { Cookie: cookie, Origin: origin };

    const noAuth = await post(fx.small, { Origin: origin });
    check("без входа: 401", noAuth.status === 401, String(noAuth.status));
    check("без входа файл не принят и не записан (ни .tmp, ни строки)", tmpFiles().length === 0);
    const rowsHttp0 = mediaCount();
    const noOrigin = await post(fx.small, { Cookie: cookie });
    const badOrigin = await post(fx.small, { Cookie: cookie, Origin: "https://evil.example" });
    const sibling = await post(fx.small, { Cookie: cookie, Origin: "http://sub.127.0.0.1" });
    check("без Origin, с чужим Origin и с «соседним» Origin: 403", [noOrigin, badOrigin, sibling].every((r) => r.status === 403), [noOrigin, badOrigin, sibling].map((r) => r.status).join());
    check("отказ по источнику ничего не записал", mediaCount() === rowsHttp0 && tmpFiles().length === 0);

    const ok = await post(fx.orientation6, authed);
    const okBody = json(ok) as { media?: { id: number; path: string; width: number; height: number; bytes: number; mime: string }; outcome?: string };
    check("загрузка через HTTP: 201, created", ok.status === 201 && okBody.outcome === "created", `${ok.status} ${ok.body.toString().slice(0, 200)}`);
    const httpPath = okBody.media?.path ?? "";
    check("адрес мастера по шаблону /media/<64 hex>.jpg", /^\/media\/[0-9a-f]{64}\.jpg$/.test(httpPath), httpPath);
    const again2 = await post(fx.orientation6, authed);
    check("повтор через HTTP: 200, existing, тот же адрес", again2.status === 200 && (json(again2) as { media?: { path: string } }).media?.path === httpPath);

    const served = await request(port, "GET", httpPath);
    check("выдача /media: 200, байты = файл на диске", served.status === 200 && sha(served.body) === httpPath.slice(7, 71), String(served.status));
    check(
      "заголовки выдачи: image/jpeg, immutable на год, nosniff, ETag",
      served.headers["content-type"] === "image/jpeg" && /immutable/.test(String(served.headers["cache-control"])) && /max-age=31536000/.test(String(served.headers["cache-control"])) && served.headers["x-content-type-options"] === "nosniff" && Boolean(served.headers.etag)
    );
    const cond = await request(port, "GET", httpPath, { headers: { "If-None-Match": String(served.headers.etag) } });
    check("условный запрос: 304", cond.status === 304);
    const traversal = await Promise.all(
      ["/media/..%2f..%2fpackage.json", "/media/%2e%2e%2f%2e%2e%2fpackage.json", `/media/${"A".repeat(64)}.jpg`, `/media/${"a".repeat(63)}.jpg`, `/media/${"a".repeat(64)}.png`, `/media/${"a".repeat(64)}.jpg%00.png`, `/media/${"a".repeat(64)}`, "/media/.tmp", `/media/${"a".repeat(64)}.jpg`].map((p) => request(port, "GET", p).then((r) => r.status))
    );
    check("странные и подделанные имена и несуществующий файл: только 404/400, ни одного 200, 3xx, 5xx", traversal.every((s) => s === 404 || s === 400), traversal.join());

    const img = (u: string, w = 640, accept = "image/webp,image/*") => request(port, "GET", `/_next/image?url=${encodeURIComponent(u)}&w=${w}&q=75`, { headers: { Accept: accept } });
    const opt = await img(httpPath);
    const optMeta = opt.status === 200 ? await sharp(opt.body).metadata() : undefined;
    check(
      `оптимизатор отдаёт загруженный мастер: 200, WebP, ≤640 px, легче мастера (${opt.body.length} < ${served.body.length})`,
      opt.status === 200 && optMeta?.format === "webp" && (optMeta?.width ?? 9999) <= 640 && opt.body.length < served.body.length,
      `${opt.status} ${opt.body.toString().slice(0, 100)}`
    );
    const optDemo = await img("/images/services/hero.png", 750);
    check("демо-картинка из /images по-прежнему оптимизируется (localPatterns)", optDemo.status === 200 && optDemo.headers["content-type"] === "image/webp", String(optDemo.status));
    const optBad = await Promise.all([img("/package.json"), img("/api/admin/media"), img(`${httpPath}?v=1`), img("/images/../package.json"), img("/_next/image")]);
    check("оптимизатор не берёт чужие пути и адреса с query: 400/404", optBad.every((r) => r.status === 400 || r.status === 404), optBad.map((r) => r.status).join());
    const optWide = await img(httpPath, 3200);
    const optWideMeta = optWide.status === 200 ? await sharp(optWide.body).metadata() : undefined;
    check("ширина 3200 из списка deviceSizes допустима, увеличения нет", optWide.status === 200 && (optWideMeta?.width ?? 0) <= (okBody.media?.width ?? 0), `${optWide.status} ${optWideMeta?.width}`);

    const refusedHttp: Reply[] = [];
    for (const name of ["heic", "gif", "truncated", "text", "pdf"]) refusedHttp.push(await post(fx[name]!, authed));
    check(
      "отказы через HTTP: HEIC 415 (с подсказкой про JPEG), GIF 415, обрезанный 422, текст 415, PDF 415",
      refusedHttp.map((r) => r.status).join() === "415,415,422,415,415" && /JPEG/.test(String(json(refusedHttp[0]!).message)) && json(refusedHttp[0]!).error === "heic_unsupported",
      refusedHttp.map((r) => r.status).join()
    );
    const tooBig = await new Promise<number>((resolve) => {
      const req = http.request({ host: "127.0.0.1", port, method: "POST", path: "/api/admin/media", agent: false, headers: { ...authed, "Content-Length": limits.MAX_UPLOAD_BYTES + 1 } }, (res) => {
        resolve(res.statusCode ?? 0);
        res.resume();
        req.destroy();
      });
      req.on("error", () => resolve(-1));
      req.write(Buffer.alloc(16, 1));
      setTimeout(() => resolve(-2), 15_000);
    });
    check("заявленный размер больше лимита: 413 сразу, не дожидаясь тела", tooBig === 413, String(tooBig));

    // Тело без Content-Length (chunked) сверх лимита
    const chunked = await new Promise<number>((resolve) => {
      const req = http.request({ host: "127.0.0.1", port, method: "POST", path: "/api/admin/media", agent: false, headers: { ...authed, "Transfer-Encoding": "chunked" } }, (res) => {
        res.resume();
        res.on("end", () => resolve(res.statusCode ?? 0));
      });
      req.on("error", () => resolve(-1));
      const piece = Buffer.alloc(1024 * 1024, 7);
      let sent = 0;
      const pump = () => {
        while (sent < 27 && req.write(piece)) sent++;
        if (sent < 27) req.once("drain", () => { sent++; pump(); });
        else req.end();
      };
      pump();
    });
    check("chunked без Content-Length, 27 МБ: 413 (или соединение закрыто сервером)", chunked === 413 || chunked === -1, String(chunked));
    for (let i = 0; i < 40 && tmpFiles().length > 0; i++) await sleep(100);
    check("после отказов по размеру временных файлов нет", tmpFiles().length === 0, tmpFiles().join(", "));

    // Обрыв соединения: временный файл удаляется, слот возвращается
    const partial = slowUpload(port, cookie, fx.big.length, fx.big.subarray(0, 200_000));
    await sleep(800);
    check("во время незаконченной загрузки на диске есть временный файл", tmpFiles().length === 1, String(tmpFiles().length));
    partial.destroy();
    await partial.closed;
    for (let i = 0; i < 80 && tmpFiles().length > 0; i++) await sleep(100);
    check("клиент оборвал соединение: временный файл удалён сервером", tmpFiles().length === 0, tmpFiles().join(", "));
    const rowsAfterAbort = mediaCount();
    check("оборванная загрузка ничего не опубликовала", rowsAfterAbort === mediaCount() && finalFiles().every((f) => db.prepare("SELECT 1 FROM media WHERE path = ?").get(`/media/${f}`)));

    // Перегрузка: два незаконченных держат допуск, третья загрузка получает 503; после обрыва слоты свободны
    const s1 = slowUpload(port, cookie, fx.big.length, fx.big.subarray(0, 100_000));
    const s2 = slowUpload(port, cookie, fx.big.length, fx.big.subarray(0, 100_000));
    await sleep(1200);
    const overload = await post(await photoLike(333, 222), authed);
    check("два незаконченных запроса держат допуск: третий получает 503 busy с Retry-After", overload.status === 503 && json(overload).error === "busy" && Boolean(overload.headers["retry-after"]), `${overload.status} ${overload.body.toString().slice(0, 100)}`);
    s1.destroy();
    s2.destroy();
    await Promise.all([s1.closed, s2.closed]);
    let recovered = 0;
    for (let i = 0; i < 80 && recovered !== 201; i++) {
      recovered = (await post(await photoLike(334, 222), authed)).status;
      if (recovered !== 201) await sleep(150);
    }
    check("после обрыва слоты возвращены: загрузка снова проходит (201)", recovered === 201, String(recovered));
    check("временных файлов нет", tmpFiles().length === 0, tmpFiles().join(", "));
    check("в журнале сервера нет необработанных ошибок", !/unhandled|TypeError|ReferenceError|UnhandledPromiseRejection/i.test(serverLog), serverLog.split("\n").filter((l) => /unhandled|Error/i.test(l)).slice(0, 4).join(" | "));

    // Согласованность файлов и строк
    const rows = db.prepare("SELECT id, path, width, height, bytes, mime FROM media WHERE source = 'uploaded'").all() as { id: number; path: string; width: number; height: number; bytes: number; mime: string }[];
    let mismatched = 0;
    for (const r of rows) {
      const file = path.join(MEDIA, path.basename(r.path));
      if (!fs.existsSync(file)) { mismatched++; continue; }
      const data = fs.readFileSync(file);
      const m = await sharp(data).metadata();
      if (sha(data) !== path.basename(r.path).slice(0, 64) || m.width !== r.width || m.height !== r.height || data.length !== r.bytes || (m.format === "jpeg" ? "image/jpeg" : "image/webp") !== r.mime) mismatched++;
    }
    check(`все строки uploaded (${rows.length}): файл есть, имя = sha256, width/height/bytes/mime = файл`, rows.length > 0 && mismatched === 0, `расходятся: ${mismatched}`);
    }
  } finally {
    if (server?.pid && server.exitCode === null) {
      try {
        process.kill(-server.pid, "SIGTERM");
      } catch {
        // уже завершился
      }
    }
    await sleep(500);
    // Рабочая база и рабочая папка фото
    const workingAfter = fs.existsSync(workingDb) ? sha(fs.readFileSync(workingDb)) : "нет";
    check("рабочая data/hotel.db не изменилась", workingAfter === workingBefore);
    check(`рабочая папка data/media не изменилась (${workingMediaBefore === "нет" ? "её нет" : "есть"})`, mediaListing() === workingMediaBefore);
    if (fs.readFileSync("tsconfig.json", "utf8") !== tsconfigBefore) {
      fs.writeFileSync("tsconfig.json", tsconfigBefore);
      console.log("  (tsconfig.json был дописан Next и возвращён)");
    }
    if (failures.length === 0) fs.rmSync(workDir, { recursive: true, force: true });
    else console.log(`\nВременная папка оставлена: ${workDir}`);
  }

  console.log(failures.length === 0 ? "\nВсё сходится." : `\nПровалов: ${failures.length}`);
  if (failures.length > 0) process.exit(1);
}

const workerRole = process.argv.find((a) => a.startsWith("--worker="));
(workerRole ? worker(workerRole.slice("--worker=".length)) : main()).catch((error) => {
  console.error(error);
  process.exit(1);
});
