import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";

/**
 * Презентационный стенд «Чем заняться» — на ВРЕМЕННОЙ базе, рабочая не открывается и не меняется:
 *
 *   npm run presentation:leisure                          # три места на главной (исходное состояние)
 *   npm run presentation:leisure -- --home=0|1|2|3        # сколько идей выбрано на главной
 *   npm run presentation:leisure -- --port=3100           # свой порт (по умолчанию — свободный)
 *   npm run presentation:leisure -- --keep                # не удалять временную папку при выходе
 *   YANDEX_TILES_API_KEY=<ключ> npm run presentation:leisure   # с настоящим ключом тайлов — в секции «Карта впечатлений» настоящие тайлы
 *
 * Содержимое — каталог из 12 идей для поездки (Сулакский каньон, Матлас, Дербент, Тобот, Сарыкум, Тарки-Тау, конные
 * прогулки, катер, активности отеля и экскурсии с гидом): его переносит в базу сам переход при первом открытии
 * (config/things-to-do.seed.ts), заполнять ничего не нужно; прежние шесть объектов скрыты. Состояния, которые зависят от базы, —
 * флаг --home (сколько идей выбрано на главной). «Нет ключа тайлов» — запуск без YANDEX_TILES_API_KEY: секции «Карта
 * впечатлений» на странице тогда нет, каталог работает. Ключ берётся только из окружения этого запуска; файл .env не читается
 * и не копируется. В админке (вход напечатан при запуске) каталог можно править: тексты, фото, точки, показ, порядок.
 *
 * База и папка фото — во временной папке ОС. Поднимается свой `next dev` на свободном порту со своей папкой сборки
 * (tmp/acceptance/next, её пути уже есть в tsconfig.json) — он не мешает обычному `npm run dev` и ничего у него не останавливает. Ctrl+C
 * останавливает только этот сервер. Писем нет: MAIL_PREVIEW_DIR во временной папке, SMTP нерабочий.
 */

const arg = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const HOME = arg("home") ?? "3";
const KEEP = process.argv.includes("--keep");
const BIN = path.join(process.cwd(), "node_modules", ".bin");

if (!["0", "1", "2", "3"].includes(HOME)) {
  console.error(`Неизвестный --home=${HOME}. Допустимо: 0, 1, 2, 3`);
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
  const work = fs.mkdtempSync(path.join(os.tmpdir(), "panorama-leisure-presentation-"));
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
    PANORAMA_CHECK_DIST_DIR: process.env.PRESENTATION_DIST_DIR ?? path.join("tmp", "acceptance", "next"),
  };
  const hasKey = (env.YANDEX_TILES_API_KEY ?? "").trim() !== "";

  const init = spawnSync(path.join(BIN, "tsx"), ["scripts/ensure-admin.ts"], { env, encoding: "utf-8" });
  if (init.status !== 0) throw new Error(`ensure-admin упал:\n${init.stdout}${init.stderr}`);

  // Состав блока на главной: переход уже положил исходные три места; для 0–2 лишние убираются так же, как это делает владелец
  const db = new Database(dbPath, { timeout: 20_000 });
  try {
    const keep = Number(HOME);
    db.prepare("DELETE FROM home_leisure_places WHERE sort_order >= ?").run(keep);
    db.prepare("UPDATE home_leisure_block SET revision = revision + 1 WHERE id = 1").run();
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

  console.log(`\nПрезентационный стенд «Чем заняться» (на главной выбрано идей: ${HOME})`);
  console.log(`  каталог:         ${base}/things-to-do`);
  console.log(`  главная:         ${base}/#location   (блок «Идеи для вашего отдыха»)`);
  console.log(`  админка:         ${base}/admin/leisure   (каталог), ${base}/admin/leisure/home   (выбор для главной)`);
  console.log(`  вход:            ${admin.email} / ${admin.password}`);
  console.log(`  база:            ${dbPath} (временная; рабочая не открывается)`);
  console.log(
    hasKey
      ? "  карта:           ключ тайлов задан в окружении запуска — секция «Карта впечатлений» показывается"
      : "  карта:           ключа тайлов нет (YANDEX_TILES_API_KEY не задан) — секции «Карта впечатлений» на странице не будет; для карты запустите с ключом"
  );
  console.log("\nДругие состояния главной: --home=0|1|2|3. Первое открытие страницы медленнее (dev-сборка). Остановить стенд: Ctrl+C.\n");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
