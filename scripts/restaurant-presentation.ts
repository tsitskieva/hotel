import "./presentation/scratchEnv"; // ПЕРВЫМ: чистые модули тянут `@/lib/db` — путь базы во временную папку до любого импорта
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { applyRestaurantPresentation } from "./presentation/applyRestaurant";
import type { RestaurantPresentationVariant } from "./presentation/restaurantData";

/**
 * Презентационный стенд страницы «Ресторан» — на ВРЕМЕННОЙ базе, рабочая не открывается и не меняется:
 *
 *   npm run presentation:restaurant                         # полный набор: часы, три PDF-меню
 *   npm run presentation:restaurant -- --variant=no-menu    # часы есть, PDF нет: меню и кнопки «Посмотреть меню» нет
 *   npm run presentation:restaurant -- --variant=weekly     # часы по дням (закрытие после полуночи, выходной), два PDF
 *   npm run presentation:restaurant -- --variant=empty      # ничего не внесено: владелец заполняет сам в админке
 *   npm run presentation:restaurant -- --port=3100          # свой порт (по умолчанию — свободный)
 *   npm run presentation:restaurant -- --keep               # не удалять временную папку при выходе
 *
 * Заполнять ничего вручную не нужно: набор (часы и три вымышленных PDF-меню) применяется сценарием
 * scripts/presentation/applyRestaurant.ts к свежей временной базе. Происхождение данных — в шапке
 * scripts/presentation/restaurantData.ts; публичных плашек нет. Рабочие базы и данные владельца это не затрагивает: ни
 * миграции, ни первый запуск набор не применяют, существующие данные сценарий не перезаписывает.
 *
 * База и папка файлов — во временной папке ОС. Поднимается свой `next dev` на свободном порту со своей папкой сборки
 * (tmp/restaurant-presentation/next, её пути уже есть в tsconfig.json) — он не мешает обычному `npm run dev` и ничего у него
 * не останавливает. Ctrl+C останавливает только этот сервер. Писем нет: MAIL_PREVIEW_DIR во временной папке, SMTP нерабочий.
 */

const arg = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const VARIANT = (arg("variant") ?? "full") as RestaurantPresentationVariant;
const KEEP = process.argv.includes("--keep");
const BIN = path.join(process.cwd(), "node_modules", ".bin");

if (!["full", "no-menu", "weekly", "empty"].includes(VARIANT)) {
  console.error(`Неизвестный --variant=${VARIANT}. Допустимо: full, no-menu, weekly, empty`);
  process.exit(2);
}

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
  const work = fs.mkdtempSync(path.join(os.tmpdir(), "panorama-restaurant-presentation-"));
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
    // PRESENTATION_DIST_DIR — только для проверки (`check:restaurant` может поднять стенд рядом со своим сервером)
    PANORAMA_CHECK_DIST_DIR: process.env.PRESENTATION_DIST_DIR ?? path.join("tmp", "restaurant-presentation", "next"),
  };

  const init = spawnSync(path.join(BIN, "tsx"), ["scripts/ensure-admin.ts"], { env, encoding: "utf-8" });
  if (init.status !== 0) throw new Error(`ensure-admin упал:\n${init.stdout}${init.stderr}`);

  const db = new Database(dbPath, { timeout: 20_000 });
  let report: ReturnType<typeof applyRestaurantPresentation>;
  try {
    report = applyRestaurantPresentation(db, { variant: VARIANT });
  } finally {
    db.close();
  }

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

  const states: Record<RestaurantPresentationVariant, string> = {
    full: "часы ресторана и завтрака (обычный текст), три PDF-меню (вымышленные блюда и цены)",
    "no-menu": "часы есть, PDF нет — секции «Меню» и кнопки «Посмотреть меню» нет, ресторан остаётся",
    weekly: "часы ресторана по дням одной строкой («Пн–Чт … Вс — выходной»), два PDF: основное меню и барная карта",
    empty: "ничего не внесено: часов нет, PDF нет — как у только что установленного сайта; владелец заполняет сам в админке",
  };
  console.log(`\nПрезентационный стенд «Ресторан» (состояние: ${VARIANT})`);
  console.log(`  ${states[VARIANT]}`);
  console.log(`  часы: ${report.hours}`);
  for (const [slot, text] of Object.entries(report.menu)) console.log(`  меню «${slot}»: ${text}`);
  console.log(`\n  страница:               ${base}/restaurant`);
  console.log(`  карточка на «Об отеле»: ${base}/about`);
  console.log(`  админка «Ресторан»:     ${base}/admin/restaurant   вход: ${admin.email} / ${admin.password}`);
  console.log(`  PDF-меню:               ${base}/restaurant/menu/main.pdf  (breakfast.pdf, bar.pdf; ?download=1 — скачивание)`);
  console.log(`  страница «Гостям» (меню там нет): ${base}/guests`);
  console.log(`  база:                   ${dbPath} (временная; рабочая не открывается)`);
  console.log("\nПервое открытие страницы медленнее (dev-сборка). Остановить стенд: Ctrl+C.\n");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
