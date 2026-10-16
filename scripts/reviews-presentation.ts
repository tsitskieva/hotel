import "./presentation/scratchEnv"; // ПЕРВЫМ: путь базы и папки фото — во временную папку до любого импорта
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";

/**
 * Стенд блока отзывов на главной — на ВРЕМЕННЫХ базе, папке фото и папке писем, рабочие не открываются:
 *
 *   npm run presentation:reviews                  # свободный порт
 *   npm run presentation:reviews -- --port=3110   # свой порт
 *   npm run presentation:reviews -- --keep        # не удалять временную папку при выходе
 *
 * Данные блока — вымышленное демо-наполнение из `siteConfig.reviewsShowcase` (не отзывы настоящего отеля): шесть отзывов с аватарами из
 * `public/images/reviews/`, рейтинг 4,8 · 126 отзывов · октябрь 2026, четыре темы. Кнопки «Все отзывы на Яндекс Картах» на демо нет —
 * ссылка на карточку отеля не настроена (`allReviews`). Состояния с другим числом отзывов, без аватара и со ссылкой в стенд не выносятся:
 * они в `npm run check:reviews`. Запускается из корня проекта (`~/prototype_hotel`). Рабочую `.env` стенд не читает и не копирует.
 *
 * Поднимается свой `next dev` на свободном порту со своей папкой сборки (tmp/reviews-presentation/next) — он не мешает
 * обычному `npm run dev` и ничего не останавливает. Ctrl+C останавливает только этот сервер. Писем нет (MAIL_PREVIEW_DIR, SMTP заменён нерабочим).
 */

const arg = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const KEEP = process.argv.includes("--keep");
const BIN = path.join(process.cwd(), "node_modules", ".bin");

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

async function main(): Promise<void> {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), "panorama-reviews-presentation-"));
  const dbPath = path.join(work, "data", "hotel.db");
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const admin = { email: "presentation@example.com", password: randomBytes(9).toString("hex") };
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    DATABASE_PATH: dbPath,
    MEDIA_DIR: path.join(work, "data", "media"),
    ADMIN_EMAIL: admin.email,
    ADMIN_PASSWORD: admin.password,
    SESSION_SECRET: randomBytes(32).toString("base64"),
    ADMIN_EMAIL_TO: admin.email,
    MAIL_PREVIEW_DIR: path.join(work, "mail"),
    SMTP_HOST: "smtp.presentation.invalid",
    SMTP_USER: "presentation",
    SMTP_PASS: "presentation",
    BOOKING_MODE: "pending",
    PANORAMA_CHECK_DIST_DIR: process.env.PRESENTATION_DIST_DIR ?? path.join("tmp", "reviews-presentation", "next"),
  };

  const init = spawnSync(path.join(BIN, "tsx"), ["scripts/ensure-admin.ts"], { env, encoding: "utf-8" });
  if (init.status !== 0) throw new Error(`ensure-admin упал:\n${init.stdout}${init.stderr}`);

  const port = Number(arg("port")) || (await freePort());
  const base = `http://127.0.0.1:${port}`;
  const server: ChildProcess = spawn(path.join(BIN, "next"), ["dev", "-p", String(port), "-H", "127.0.0.1"], {
    env: { ...env, PUBLIC_SITE_URL: base, NEXT_TELEMETRY_DISABLED: "1" },
    detached: true,
    stdio: ["ignore", "pipe", "pipe"],
  });
  let log = "";
  server.stdout?.on("data", (d) => (log += d));
  server.stderr?.on("data", (d) => (log += d));

  let stopped = false;
  const stop = () => {
    if (stopped) return;
    stopped = true;
    if (server.pid && server.exitCode === null) {
      try {
        process.kill(-server.pid, "SIGTERM");
      } catch {
        // уже завершился
      }
    }
    if (!KEEP) fs.rmSync(work, { recursive: true, force: true });
    console.log(KEEP ? `\nСервер остановлен. Временная папка оставлена: ${work}` : "\nСервер остановлен, временная папка удалена.");
    process.exit(0);
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
  server.on("exit", () => {
    if (!stopped) {
      console.error(`\nСервер завершился сам.\n${log.slice(-1500)}`);
      stop();
    }
  });

  const deadline = Date.now() + 120_000;
  while (Date.now() < deadline && !/Ready in/.test(log)) await new Promise((r) => setTimeout(r, 400));
  if (!/Ready in/.test(log)) {
    console.error(`Сервер не поднялся.\n${log.slice(-1500)}`);
    stop();
    return;
  }

  console.log("\nСтенд блока отзывов на главной (вымышленное демо-наполнение)");
  console.log(`  главная:         ${base}/`);
  console.log(`  прямая ссылка:   ${base}/#reviews`);
  console.log(`  «Об отеле»:      ${base}/about  (рейтинг внизу; кнопка «Читать отзывы» → /#reviews)`);
  console.log(`  база:            ${dbPath} (временная; рабочая не открывается)`);
  console.log("\nПервое открытие страницы медленнее (dev-сборка). Остановить стенд: Ctrl+C.\n");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
