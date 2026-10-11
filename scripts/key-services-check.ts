import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";

/**
 * Блок «Ключевые услуги» (шаг C4) на новой базе после переноса C2.
 *
 *   npm run check:key-services
 *
 * Проверяет кодом записи (setKeyComposition, updateService) и публичного читателя
 * (lib/showcase.ts) в дочернем процессе — сценарии scripts/key-services-scenarios.ts:
 * 1. читатель: только единая модель (правка прежнего блока, возможностей и строк расписания и
 *    фактов карточки не меняет), только показанные ключевые по key_sort_order; заголовок с
 *    подстановкой названия, текст, фото с подписью, статус, факты по порядку, «Стоимость» из
 *    заявки («Бесплатно» у бесплатной) или владельца; 0 и одна в базе — блока нет;
 * 2. состав: 0, 2, 3, 4 — можно; 1 и 5 — отказ без записи; порядок; 4 → другие 4 одним
 *    сохранением; убранная — скрытая ключевая с данными; выбранная обычная — ключевая с
 *    категорией и фактами; заявку не трогает;
 * 3. отказы без записи: нет текста, нет фото, несуществующая, повтор, частичная ошибка,
 *    устаревший состав (stale);
 * 4. правка одной услуги правило не обходит, показанная по одной — в конец, места 0..N−1.
 * И гонки: три одновременные записи состава с одним ожидаемым составом (отдельные процессы с
 * общим моментом старта): проходит ровно одна, остальные — stale; итог — допустимый состав,
 * места 0..N−1, сайт показывает его же.
 *
 * Рабочая база не открывается: новая база во временной папке ОС. Писем нет. Падение — код 1.
 */

const WORK_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "panorama-key-services-"));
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
  ADMIN_EMAIL: admin ? "key-services-check@example.com" : "",
  ADMIN_PASSWORD: admin ? randomBytes(12).toString("hex") : "",
});

function parse<T>(stdout: string): T {
  return JSON.parse(stdout.slice(stdout.lastIndexOf("@@") + 2)) as T;
}

function runSync<T>(dbPath: string, args: string[]): T {
  const r = spawnSync(TSX, ["scripts/key-services-scenarios.ts", ...args], { encoding: "utf-8", env: env(dbPath) });
  if (r.status !== 0) throw new Error(`сценарии упали: ${r.stderr.slice(-800)}`);
  return parse<T>(r.stdout);
}

function runAsync<T>(dbPath: string, args: string[]): Promise<T> {
  return new Promise((resolve, reject) => {
    const child = spawn(TSX, ["scripts/key-services-scenarios.ts", ...args], { env: env(dbPath) });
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

type Result = { ok: boolean; error?: string };

async function main() {
  console.log(`Копии: ${WORK_DIR}\n\nНовая база (после переноса C2):`);
  const fresh = path.join(WORK_DIR, "fresh", "data", "hotel.db");
  fs.mkdirSync(path.dirname(fresh), { recursive: true });
  const init = spawnSync(TSX, ["scripts/ensure-admin.ts"], { encoding: "utf-8", env: env(fresh, true) });
  check("первый запуск без ошибок", init.status === 0, `${init.stdout}${init.stderr}`);
  if (init.status !== 0) return finish();

  console.log("\nСценарии:");
  const results = runSync<{ name: string; ok: boolean; detail?: string }[]>(await copyOf(fresh, "scenarios"), []);
  for (const r of results) check(r.name, r.ok, r.detail ?? "");

  console.log(`\nГонки (${ROUNDS} раундов, три записи состава разом с одним ожидаемым составом):`);
  for (let round = 1; round <= ROUNDS; round++) {
    const db = await copyOf(fresh, `race-${round}`);
    runSync(db, ["--race=prepare"]);
    const at = String(Date.now() + 1500);
    const writes = await Promise.all(["a", "b", "c"].map((name) => runAsync<Result>(db, [`--race=${name}`, `--at=${at}`])));
    const state = runSync<{ shown: string[]; orders: number[]; cards: string[] }>(db, ["--race=state"]);
    const allowed = state.shown.length === 0 || (state.shown.length >= 2 && state.shown.length <= 4);
    check(
      `раунд ${round}: прошла ровно одна запись, остальные — stale; итог допустимый, места 0..N−1, сайт — тот же состав`,
      writes.filter((r) => r.ok).length === 1 &&
        writes.filter((r) => r.error === "stale").length === 2 &&
        allowed &&
        JSON.stringify(state.orders) === JSON.stringify(state.shown.map((_, i) => i)) &&
        JSON.stringify(state.cards) === JSON.stringify(state.shown),
      JSON.stringify({ writes, state })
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
