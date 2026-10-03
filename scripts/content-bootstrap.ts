import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";
import { BootstrapRefusal } from "@/lib/contentBootstrap/derive";
import { dumpModel } from "@/lib/contentBootstrap/dump";
import { configSources } from "@/lib/contentBootstrap/sources";
import { parseParts, runSync, type SyncResult } from "@/lib/contentBootstrap/sync";

/**
 * Перенос текущего отеля в новую модель (задача 20, этап 4). Ядро категорий номеров сайт читает
 * из базы с этапа 5, и части `rooms` у команды больше нет: категории создаёт и переключает
 * открытие базы (lib/db/roomCategoriesHandoff.ts). Остальные части пишут то, что сайт пока
 * берёт из конфига и services: фото, удобства, «Главное в номере», витрину.
 *
 *   npm run content:bootstrap                    # проверка: что изменилось бы; ничего не пишет
 *   npm run content:bootstrap -- --apply         # записать
 *   npm run content:bootstrap -- --report        # показать новую модель и куда попал каждый текст
 *   npm run content:bootstrap -- --part=room_photos,room_feature   # только эти части
 *   npm run content:bootstrap -- --db=/путь/копия.db        # другая база (по умолчанию DATABASE_PATH)
 *
 * Коды: 0 — модель совпадает с источниками (или записана); 1 — проверка нашла расхождения;
 * 2 — отказ, ничего не записано: источники противоречат решениям владельца или аргументы
 * непонятны (разбор строгий: незнакомое слово, `--db` без `=` — отказ).
 * Отказ касается только частей прогона: неоднозначность витрины не мешает `--part=room_photos`.
 *
 * Сама команда нигде не запускается: ни при старте сайта, ни при сборке, ни при выкладке.
 * Проверка работает на копии базы в памяти, рабочий файл открывается только на чтение.
 * Структуру базы команда не создаёт и не мигрирует, категории не переключает: это делает обычный
 * запуск (db:ensure-admin); на непереключённой базе — отказ.
 *
 * Переходная: часть удаляется этапом, который переключает её данные (список — lib/contentBootstrap/sync.ts),
 * после последней — вся команда.
 */

interface Options {
  apply: boolean;
  report: boolean;
  part?: string;
  db?: string;
}

/**
 * Аргументы разбираются строго: незнакомое слово — отказ, а не молчание. Иначе `--db /путь`
 * (через пробел) терял бы путь, и `--apply` записал бы в базу из DATABASE_PATH, а `--Apply`
 * молча превращался бы в проверку. Отказ — до того, как открыта какая-либо база.
 */
function parseArgs(argv: string[]): Options {
  const options: Options = { apply: false, report: false };
  const problems: string[] = [];
  const seen = new Set<string>();
  for (const a of argv) {
    const [flag, ...rest] = a.split("=");
    const value = rest.join("=");
    if (seen.has(flag!)) problems.push(`${flag} указан дважды`);
    seen.add(flag!);
    if (a === "--apply") options.apply = true;
    else if (a === "--report") options.report = true;
    else if ((flag === "--part" || flag === "--db") && a.includes("=")) {
      if (value.trim() === "") problems.push(`у ${flag} пустое значение`);
      else if (flag === "--part") options.part = value;
      else options.db = value;
    } else if (a === "--part" || a === "--db") problems.push(`${a} пишется со знаком равенства: ${a}=…`);
    else problems.push(`неизвестный аргумент «${a}»`);
  }
  if (problems.length > 0) {
    throw new BootstrapRefusal([...problems, "допустимо: --apply, --report, --part=a,b, --db=/путь/база.db"]);
  }
  return options;
}

function printChanges(result: SyncResult, verb: string): void {
  const rows = Object.entries(result.changes);
  if (rows.length === 0) console.log("  изменений нет");
  for (const [table, c] of rows) {
    console.log(`  ${table}: ${verb} +${c.inserted} ~${c.updated} −${c.deleted}`);
  }
  for (const warning of result.warnings) console.log(`  предупреждение: ${warning}`);
  for (const note of result.model.notes) console.log(`  заметка: ${note}`);
}

function printReport(db: Database.Database, result: SyncResult): void {
  const model = dumpModel(db);
  console.log("\nКатегории:");
  for (const c of model.categories) {
    console.log(
      `  ${c.id} «${c.name}» — ${c.price_per_night} ₽, номеров ${c.units_count}, ${c.is_active ? "в продаже" : "снята с продажи"}`
    );
    console.log(`    фото: ${c.photos.join(", ") || "нет"}`);
    console.log(`    «Главное в номере»: ${c.feature.enabled ? `«${c.feature.heading}», фото ${c.feature.media}` : "нет"}`);
    console.log(`    удобства: ${c.amenities.join(", ")}`);
  }
  console.log(`\nКаталог удобств (${model.amenities.length}):`);
  for (const a of model.amenities) console.log(`  ${a.sort_order}. [${a.group_key}] ${a.name}`);
  console.log("\nВитрина услуг:");
  for (const s of model.services) {
    if (!s.display_name && s.media.length === 0) {
      console.log(`  ${s.id}: витрины нет`);
      continue;
    }
    console.log(`  ${s.id}: «${s.display_name}», ${s.card_status ?? "без бейджа"}, расписание ${s.schedule ?? "—"}`);
    console.log(`    факты: ${s.details.join(" · ") || "—"}; фото: ${s.media.join(", ") || "нет"}`);
  }
  console.log(`\nВозможности отеля (${model.hotelAmenities.length}):`);
  for (const h of model.hotelAmenities) {
    console.log(`  «${h.name}»${h.description ? ` — ${h.description}` : ""}${h.media ? ` [фото ${h.media}]` : ""}`);
    if (h.detail_description) console.log(`    полный текст: ${h.detail_description}`);
    if (h.schedule || h.details.length || h.card_status) {
      console.log(`    ${h.card_status ?? "без бейджа"}; расписание ${h.schedule ?? "—"}; факты: ${h.details.join(" · ") || "—"}`);
    }
  }
  console.log("\nРазмещения:");
  for (const [block, groups] of Object.entries(model.placements)) {
    for (const [group, refs] of Object.entries(groups)) {
      console.log(`  ${block}${group ? `/${group}` : ""}: ${refs.map((r) => ("service" in r ? `услуга ${r.service}` : `«${r.hotelAmenity}»`)).join(", ")}`);
    }
  }
  console.log("\nКуда попали тексты, которые сведены или связаны с услугой:");
  for (const entry of result.model.ledger) {
    if (entry.fate === "название" || entry.fate === "короткий текст" || entry.fate === "полный текст" || entry.fate === "витринное название") continue;
    console.log(`  ${entry.where}: «${entry.text}» → ${entry.entity}: ${entry.fate}`);
  }
}

/**
 * Копия базы в памяти. Снимок WAL-базы помнит в заголовке режим WAL, а у базы в памяти его нет —
 * без правки двух байтов (версии записи и чтения, 18–19) она не открывается для записи.
 */
function memoryCopy(db: Database.Database): Database.Database {
  const image = db.serialize();
  image[18] = 1;
  image[19] = 1;
  return new Database(image);
}

function main(): number {
  const { apply, report, part, db: dbArg } = parseArgs(process.argv.slice(2));
  const dbPath = path.resolve(dbArg ?? process.env.DATABASE_PATH ?? path.join("data", "hotel.db"));
  const parts = parseParts(part);
  if (!fs.existsSync(dbPath)) {
    console.error(`Нет базы ${dbPath}. Сначала: npm run db:ensure-admin`);
    return 2;
  }
  console.log(`База: ${dbPath}`);
  console.log(`Части: ${parts.join(", ")}`);

  if (apply) {
    const db = new Database(dbPath, { fileMustExist: true });
    try {
      const result = runSync(db, configSources, parts);
      console.log("Записано:");
      printChanges(result, "записано");
      if (report) printReport(db, result);
    } finally {
      db.close();
    }
    return 0;
  }

  // Проверка и отчёт: тот же перенос на копии в памяти — рабочий файл не меняется
  const source = new Database(dbPath, { readonly: true, fileMustExist: true });
  let copy: Database.Database;
  try {
    copy = memoryCopy(source);
  } finally {
    source.close();
  }
  try {
    if (report) {
      // Отчёт — о том, что лежит в базе сейчас; расхождение с источниками — отдельной строкой
      const current = memoryCopy(copy);
      const result = runSync(copy, configSources, parts);
      printReport(current, result);
      current.close();
      console.log(`\nСовпадает с источниками: ${result.total === 0 ? "да" : `нет — расхождений ${result.total}`}`);
      return result.total === 0 ? 0 : 1;
    }
    const result = runSync(copy, configSources, parts);
    console.log(result.total === 0 ? "Новая модель совпадает с источниками." : "Перенос изменил бы:");
    printChanges(result, "было бы");
    if (result.total > 0) console.log("Записать: npm run content:bootstrap -- --apply");
    return result.total === 0 ? 0 : 1;
  } finally {
    copy.close();
  }
}

try {
  process.exitCode = main();
} catch (error) {
  if (error instanceof BootstrapRefusal) {
    console.error(error.message);
    process.exitCode = 2;
  } else {
    throw error;
  }
}
