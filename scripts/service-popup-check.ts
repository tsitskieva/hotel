import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

/**
 * Окно подробностей услуги (шаг C6) на новой базе после переноса C2.
 *
 *   npm run check:service-popup
 *
 * Проверяет публичных читателей (lib/showcase.ts) и запись (lib/db/services.ts) в дочернем
 * процессе — сценарии scripts/service-popup-scenarios.ts:
 * 1. окно есть только у включённых подробностей с текстом; у ключевой и у обычной одинаковое;
 * 2. данные окна — из единой модели: заголовок на сайте, свой текст (не тизер), фото, статус,
 *    факты в порядке владельца с системной подписью и иконкой, действие none / contact;
 * 3. фото, статус и факты необязательны — у окна без них этих полей нет;
 * 4. «Стоимость»: «Бесплатно» у бесплатной предлагаемой, цена заявки у платной, ручное значение у
 *    непредлагаемой;
 * 5. расширенная и скрытая — без окна; выключение не стирает текст; без текста включить нельзя;
 * 6. карточка ключевой и строка списка сами не меняются.
 *
 * Рабочая база не открывается: новая база во временной папке ОС. Писем нет. Падение — код 1.
 */

const WORK_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "panorama-service-popup-"));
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
    ADMIN_EMAIL: "service-popup-check@example.com",
    ADMIN_PASSWORD: randomBytes(12).toString("hex"),
  };
  const init = spawnSync(TSX, ["scripts/ensure-admin.ts"], { encoding: "utf-8", env });
  check("первый запуск без ошибок", init.status === 0, `${init.stdout}${init.stderr}`);
  if (init.status !== 0) return finish();

  console.log("\nСценарии:");
  const run = spawnSync(TSX, ["scripts/service-popup-scenarios.ts"], { encoding: "utf-8", env: { ...env, ADMIN_EMAIL: "", ADMIN_PASSWORD: "" } });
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
