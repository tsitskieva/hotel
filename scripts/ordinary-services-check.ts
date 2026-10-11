import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

/**
 * Список «Ещё для вашего комфорта» (шаг C5 «Страницы услуг») на новой базе после переноса C2.
 *
 *   npm run check:ordinary-services
 *
 * Проверяет кодом записи (lib/db/services.ts, lib/db/serviceCategories.ts) и публичного читателя
 * (lib/showcase.ts) в дочернем процессе — сценарии scripts/ordinary-services-scenarios.ts:
 * 1. читатель: только единая модель (прежние строки блока и возможности отеля не влияют), только
 *    показанные обычные, ключевые не попадают, строка — один заголовок, иконка системная;
 * 2. скрыть → переставить оставшиеся → вернуть: вернувшаяся в конце, без дублей, места 0..N−1,
 *    данные услуги не меняются; последняя скрытая — категории нет;
 * 3. перенос в другую категорию — в конец новой, данные и представление на месте;
 * 4. обычная ↔ ключевая, обычная → расширенная: одна услуга — одно представление;
 * 5. категории: выключение и включение без потерь, название (своё, по умолчанию, занятое,
 *    длинное), порядок категорий и порядок внутри (stale);
 * 6. пустые категории, одна категория, одна услуга, 0 обычных — список пуст;
 * 7. регрессия: ключевые и заявка (список, цены, расчёт) не меняются; бесплатная — без цены;
 * 8. защита удаления совпадает с выводом модели для «Сервиса и заботы».
 *
 * Рабочая база не открывается: новая база во временной папке ОС. Писем нет. Падение — код 1.
 */

const WORK_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "panorama-ordinary-services-"));
const TSX = path.join(process.cwd(), "node_modules", ".bin", "tsx");

const failures: string[] = [];
function check(name: string, ok: boolean, detail = ""): void {
  console.log(`  ${ok ? "✓" : "✗"} ${name}${ok || !detail ? "" : ` — ${detail}`}`);
  if (!ok) failures.push(name);
}

function main() {
  console.log(`Копии: ${WORK_DIR}\n\nНовая база (после переноса C2):`);
  const fresh = path.join(WORK_DIR, "fresh", "data", "hotel.db");
  fs.mkdirSync(path.dirname(fresh), { recursive: true });
  const env = {
    ...process.env,
    DATABASE_PATH: fresh,
    ADMIN_EMAIL: "ordinary-services-check@example.com",
    ADMIN_PASSWORD: randomBytes(12).toString("hex"),
  };
  const init = spawnSync(TSX, ["scripts/ensure-admin.ts"], { encoding: "utf-8", env });
  check("первый запуск без ошибок", init.status === 0, `${init.stdout}${init.stderr}`);
  if (init.status !== 0) return finish();

  console.log("\nСценарии:");
  const run = spawnSync(TSX, ["scripts/ordinary-services-scenarios.ts"], { encoding: "utf-8", env: { ...env, ADMIN_EMAIL: "", ADMIN_PASSWORD: "" } });
  if (run.status !== 0) {
    check("сценарии выполнились", false, run.stderr.slice(-1200));
    return finish();
  }
  const results = JSON.parse(run.stdout.slice(run.stdout.lastIndexOf("@@") + 2)) as { name: string; ok: boolean; detail?: string }[];
  for (const r of results) check(r.name, r.ok, r.detail ?? "");
  finish();
}

function finish() {
  console.log(failures.length === 0 ? "\nВсё в порядке." : `\nПРОВАЛ (${failures.length}). Временная папка оставлена: ${WORK_DIR}`);
  if (failures.length === 0) fs.rmSync(WORK_DIR, { recursive: true, force: true });
  else process.exitCode = 1;
}

main();
