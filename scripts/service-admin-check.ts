import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";

/**
 * Правка публичного контекста услуги (шаг C3) на новой базе после переноса C2.
 *
 *   npm run check:service-admin
 *
 * Проверяет кодом записи (lib/db/services.ts) в дочернем процессе — сценарии
 * scripts/service-admin-scenarios.ts:
 * 1. показ на сайте: скрытая хранит всё, при возврате всё как было; заявка не задета;
 * 2. представление: показанной нужно, обычной — категория, ключевой — фото и текст карточки;
 * 3. ключевые: 0 или 2–4 показанных, 1 и 5 — отказ, скрытая не считается и возвращается на место;
 * 4. расширенные: до 3 показанных, скрытая не считается;
 * 5. факты: до 4, тип не повторяется, значение обязательно, порядок, удаление, справочник;
 * 6. «Стоимость»: у предлагаемой — из цены; снять с заявки — нужно значение или убрать факт;
 *    включить — ручное значение снимается; порядок формы заявки — включённая в конце;
 * 7. подробности: текст при включении, выключение ничего не стирает, действие из справочника;
 * 8. перенесённые услуги: правка не теряет факты, фото и место.
 * И гонки: две одновременные попытки показать пятую ключевую и три — четвёртую расширенную
 * (отдельные процессы с общим моментом старта): проходит ровно одна, лимит не обойти.
 *
 * Рабочая база не открывается: новая база во временной папке ОС. Писем нет. Падение — код 1.
 */

const WORK_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "panorama-service-admin-"));
const TSX = path.join(process.cwd(), "node_modules", ".bin", "tsx");
const ROUNDS = 5;

const failures: string[] = [];
function check(name: string, ok: boolean, detail = ""): void {
  console.log(`  ${ok ? "✓" : "✗"} ${name}${ok || !detail ? "" : ` — ${detail}`}`);
  if (!ok) failures.push(name);
}

const env = (dbPath: string, admin = false): NodeJS.ProcessEnv => ({
  ...process.env,
  DATABASE_PATH: dbPath,
  ADMIN_EMAIL: admin ? "service-admin-check@example.com" : "",
  ADMIN_PASSWORD: admin ? randomBytes(12).toString("hex") : "",
});

function parse<T>(stdout: string): T {
  return JSON.parse(stdout.slice(stdout.lastIndexOf("@@") + 2)) as T;
}

function runSync<T>(dbPath: string, args: string[]): T {
  const r = spawnSync(TSX, ["scripts/service-admin-scenarios.ts", ...args], { encoding: "utf-8", env: env(dbPath) });
  if (r.status !== 0) throw new Error(`сценарии упали: ${r.stderr.slice(-800)}`);
  return parse<T>(r.stdout);
}

function runAsync<T>(dbPath: string, args: string[]): Promise<T> {
  return new Promise((resolve, reject) => {
    const child = spawn(TSX, ["scripts/service-admin-scenarios.ts", ...args], { env: env(dbPath) });
    let out = "";
    let err = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err += d));
    child.on("close", (code) => (code === 0 ? resolve(parse<T>(out)) : reject(new Error(err.slice(-800)))));
  });
}

async function copyOf(source: string, name: string): Promise<string> {
  const target = path.join(WORK_DIR, name, "hotel.db");
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const db = new Database(source, { readonly: true, fileMustExist: true });
  try {
    await db.backup(target);
  } finally {
    db.close();
  }
  return target;
}

type Result = { ok: boolean; error?: string; count?: number };

async function main() {
  console.log(`Копии: ${WORK_DIR}\n\nНовая база (после переноса C2):`);
  const fresh = path.join(WORK_DIR, "fresh", "data", "hotel.db");
  fs.mkdirSync(path.dirname(fresh), { recursive: true });
  const init = spawnSync(TSX, ["scripts/ensure-admin.ts"], { encoding: "utf-8", env: env(fresh, true) });
  check("первый запуск без ошибок", init.status === 0, `${init.stdout}${init.stderr}`);
  if (init.status !== 0) return finish();

  console.log("\nСценарии правки:");
  const results = runSync<{ name: string; ok: boolean; detail?: string }[]>(await copyOf(fresh, "scenarios"), []);
  for (const r of results) check(r.name, r.ok, r.detail ?? "");

  console.log(`\nГонки (${ROUNDS} раундов, отдельные процессы с общим моментом старта):`);
  for (let round = 1; round <= ROUNDS; round++) {
    const db = await copyOf(fresh, `race-${round}`);
    const counts = runSync<{ key: number; expanded: number }>(db, ["--race=prepare"]);
    const at = String(Date.now() + 1500);
    const keys = await Promise.all(["key-laundry", "key-taxi"].map((name) => runAsync<Result>(db, [`--race=${name}`, `--at=${at}`])));
    const at2 = String(Date.now() + 1500);
    const expanded = await Promise.all(
      ["expanded-1", "expanded-2", "expanded-3"].map((name) => runAsync<Result>(db, [`--race=${name}`, `--at=${at2}`]))
    );
    const after = runSync<{ key: number; expanded: number }>(db, ["--race=counts"]);
    check(
      `раунд ${round}: из 3 ключевых две разом пытаются показаться — прошла одна, стало 4`,
      counts.key === 3 && keys.filter((r) => r.ok).length === 1 && keys.some((r) => r.error === "key_count_invalid") && after.key === 4,
      JSON.stringify({ counts, keys, after })
    );
    check(
      `раунд ${round}: из 2 расширенных три разом пытаются показаться — прошла одна, стало 3`,
      counts.expanded === 2 && expanded.filter((r) => r.ok).length === 1 && expanded.filter((r) => r.error === "expanded_limit").length === 2 && after.expanded === 3,
      JSON.stringify({ expanded, after })
    );
  }
  finish();
}

function finish() {
  console.log(failures.length === 0 ? "\nВсё в порядке." : `\nПРОВАЛ (${failures.length}). Временная папка оставлена: ${WORK_DIR}`);
  if (failures.length === 0) fs.rmSync(WORK_DIR, { recursive: true, force: true });
  else process.exitCode = 1;
}

void main();
