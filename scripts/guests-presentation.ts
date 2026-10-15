import "./presentation/scratchEnv"; // ПЕРВЫМ: чистые модули тянут `@/lib/db` — путь базы во временную папку до любого импорта
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { clearLegalDetails, readLegalVersion } from "@/lib/db/legalDetails";
import { applyPresentationDataset } from "./presentation/apply";

/**
 * Презентационный стенд страницы «Гостям» — на ВРЕМЕННОЙ базе, рабочая не открывается и не меняется:
 *
 *   npm run presentation:guests                       # полный набор: реквизиты, 4 документа, ссылка на правила
 *   npm run presentation:guests -- --variant=empty    # нет реквизитов и документов: секции и якоря скрыты
 *   npm run presentation:guests -- --variant=no-rules # документы без назначения «Правила проживания»: ссылки нет
 *   npm run presentation:guests -- --variant=no-bank  # реквизиты без банковских полей: группы «Банковские реквизиты» нет
 *   npm run presentation:guests -- --port=3100        # свой порт (по умолчанию — свободный)
 *   npm run presentation:guests -- --keep             # не удалять временную папку при выходе
 *   (`npm run demo:guests` — прежнее имя той же команды)
 *
 * Заполнять ничего вручную не нужно: набор (вымышленные реквизиты и четыре документа — «Правила проживания», «Условия
 * бронирования, оплаты и отмены», «Политика конфиденциальности», «Согласие на обработку персональных данных») применяется
 * сценарием scripts/presentation/apply.ts к свежей временной базе. Происхождение данных — в шапке
 * scripts/presentation/data.ts и в документации; публичных плашек нет. Рабочие базы и другие данные это не затрагивает:
 * ни миграции, ни первый запуск набор не применяют, существующие данные владельца сценарий не перезаписывает.
 *
 * База и папка фото — во временной папке ОС. Поднимается свой `next dev` на свободном порту со своей папкой сборки
 * (tmp/acceptance/next, её пути уже есть в tsconfig.json) — он не мешает обычному `npm run dev` и ничего у него не
 * останавливает. Ctrl+C останавливает только этот сервер. Писем нет: MAIL_PREVIEW_DIR во временной папке, SMTP нерабочий.
 */

const arg = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const VARIANT = arg("variant") ?? "full";
const KEEP = process.argv.includes("--keep");
const BIN = path.join(process.cwd(), "node_modules", ".bin");

if (!["full", "empty", "no-rules", "no-bank"].includes(VARIANT)) {
  console.error(`Неизвестный --variant=${VARIANT}. Допустимо: full, empty, no-rules, no-bank`);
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
  const work = fs.mkdtempSync(path.join(os.tmpdir(), "panorama-guests-presentation-"));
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
    // PRESENTATION_DIST_DIR — только для проверки (`check:guests` поднимает стенд рядом со своим сервером)
    PANORAMA_CHECK_DIST_DIR: process.env.PRESENTATION_DIST_DIR ?? path.join("tmp", "acceptance", "next"),
  };

  const init = spawnSync(path.join(BIN, "tsx"), ["scripts/ensure-admin.ts"], { env, encoding: "utf-8" });
  if (init.status !== 0) throw new Error(`ensure-admin упал:\n${init.stdout}${init.stderr}`);

  let report = "";
  const db = new Database(dbPath, { timeout: 20_000 });
  try {
    if (VARIANT === "empty") {
      clearLegalDetails(db, readLegalVersion(db));
      report = "реквизиты очищены, документов нет";
    } else {
      const result = applyPresentationDataset(db, { withoutRulesPurpose: VARIANT === "no-rules", withoutBank: VARIANT === "no-bank" });
      report = `реквизиты — ${result.legal}; документы — ${result.documents}`;
    }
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

  const states: Record<string, string> = {
    full: "вымышленные реквизиты с банковскими полями, 4 документа (все показаны), «Правила проживания» назначены",
    empty: "реквизитов и документов нет — секции «Реквизиты» и «Документы» и их якоря скрыты, ссылки «Полные правила» нет",
    "no-rules": "реквизиты и документы есть, назначения «Правила проживания» нет — кнопки «Полные правила проживания» нет, правила остаются",
    "no-bank": "реквизиты без банковских полей — группы «Банковские реквизиты» нет, «Юридическая информация» занимает всю ширину",
  };
  console.log(`\nПрезентационный стенд «Гостям» (состояние: ${VARIANT})`);
  console.log(`  ${states[VARIANT]}`);
  console.log(`  применение набора: ${report}`);
  console.log(`  страница:        ${base}/guests`);
  console.log(`  админка:         ${base}/admin/legal   вход: ${admin.email} / ${admin.password}`);
  console.log(`  реквизиты (стр.): ${base}/legal/details`);
  console.log(`  база:            ${dbPath} (временная; рабочая не открывается)`);
  console.log("\nПервое открытие страницы медленнее (dev-сборка). Остановить стенд: Ctrl+C.\n");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
