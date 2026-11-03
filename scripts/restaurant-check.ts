import "./restaurantCheckEnv"; // ПЕРВЫМ: путь базы во временную папку до любого импорта, который мог бы открыть базу
import { findChrome, startUiSession } from "./restaurantUiDrive";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { restaurantConfig, restaurantDepartmentIds } from "@/config/restaurant.config";
import { siteConfig } from "@/config/site.config";
import { DEPARTMENT_CONTACT_REFERENCES } from "@/lib/db/departmentContactReferences";
import { deleteMenuFile, putMenuFile, readMenuFile, readMenuHead, readMenuSlot, readMenuSlots } from "@/lib/db/restaurantMenu";
import { readHours, replaceHours } from "@/lib/db/restaurantHours";
import { resolveDepartmentChannels, type DepartmentContactLookup } from "@/lib/departmentChannels";
import { MAX_DOCUMENT_BYTES, checkPdfBytes, formatDocumentSize } from "@/lib/documentFile";
import { RESTAURANT_MENU_SLOTS, menuUrl, type RestaurantMenuSlot } from "@/lib/restaurantMenu";
import { serveRestaurantMenu, type MenuServeDeps } from "@/lib/restaurantMenuResponse";
import {
  HOURS_ERROR_TEXT,
  HOURS_MAX,
  HOURS_PLACEHOLDERS,
  checkHoursField,
  hoursLength,
  isOverLimit,
  normalizeHoursText,
} from "@/lib/restaurantHours";
import {
  RESTAURANT_GALLERY_MAX,
  RESTAURANT_GALLERY_PREVIEW,
  buildRestaurantSummary,
  buildRestaurantView,
  menuColumns,
  resolveCtaButton,
  resolveRestaurantGallery,
  type RestaurantPageConfig,
  type RestaurantViewInput,
} from "@/lib/restaurantPage";
import { emptyWeek, legacyHoursText, type DayValue, type WeekSchedule } from "@/lib/restaurantSchedule";
import { SECTION_HAS_PAGE } from "@/lib/sitePages";
import { resolveSections } from "@/lib/siteSections";
import { GALLERY_GRID_CLASS } from "@/components/about/galleryLayout";
import { restaurantGalleryLayout } from "@/components/restaurant/galleryLayout";
import { makeDemoPdf } from "./demoPdf";
import { RESTAURANT_PDF_DIR, applyRestaurantPresentation } from "./presentation/applyRestaurant";
import { PRESENTATION_HOURS, PRESENTATION_MENUS, buildMenuHtml } from "./presentation/restaurantData";

/**
 * Страница «Ресторан» (/restaurant), админка «Ресторан» (/admin/restaurant), PDF-меню (/restaurant/menu/<slot>.pdf) и расписания.
 *
 *   npm run check:restaurant                 # всё
 *   npm run check:restaurant -- --skip-http  # только часть А: без сервера
 *   RESTAURANT_OLD_DB=<путь>                 # временная копия базы, созданной прежним кодом (проверка обновления прежней базы)
 *
 * ВСЕ БАЗЫ, ПАПКИ И СЕРВЕР — ВО ВРЕМЕННОЙ ПАПКЕ ОС. Рабочая база и media не открываются: путей из .env и DATABASE_PATH скрипт не
 * берёт, свои задаёт сам до запуска любого кода, открывающего базу (scripts/restaurantCheckEnv.ts — первым импортом). Писем нет
 * (MAIL_PREVIEW_DIR во временной папке, SMTP нерабочий). Сервер — `next dev` на свободном порту со своей папкой сборки
 * `tmp/restaurant-check/next`, рядом с обычным `npm run dev` и другими проверками.
 *
 * Часть А — без сервера:
 *  1. часы — обычный текст: нормализация, лимит 80 символов (с исключением для перенесённого неизменённого значения), текст не
 *     интерпретируется; конвертер прежних структурных расписаний в текст (дни, выходные, круглосуточно, закрытие на следующие сутки);
 *  2. ограничения таблиц: часы (одна строка, без переводов строк), меню (bytes = длина BLOB, хэш);
 *  3. запись часов: два поля, версия, `stale`, A → B → A, третья запись перед заменой, атомарность, очистка, гонки двух и восьми процессов;
 *  4. запись меню: версии не откатываются после удаления, `stale`, неудачная замена оставляет файл, гонки;
 *  5. страница: матрица условий показа блоков, меню 0/1/2/3, канал связи без подмены, «другие отели», галерея 0…31, фото по ролям
 *     (размеры и вес), единый источник часов;
 *  6. контакты: каналы без часов подразделения, запись в реестре защиты удаления;
 *  7. выдача PDF: доступность проверяется до 304 (раздел выключен, позиция отключена студией);
 *  8. отделение меню от юридических документов: таблицы, назначение, лимит, чтение;
 *  9. обновление прежней базы: прежние таблицы не меняются, добавлены только таблицы ресторана; 9б. одноразовый перенос прежних
 *     структурных расписаний в текст (пустое, ежедневное, недельное, ночное, круглосуточное, длинное; повторный запуск, правки и очистка
 *     владельцем не перезаписываются и не восстанавливаются);
 * 10. резервная копия и восстановление: побайтово;
 * 11. исходники: рубежи, которые держит код (защиты ручек, якорь меню, нет вложенных ссылок, Hero без интерактивности, CTA без фото);
 * 12. презентационный набор: PDF настоящие и читаемые, без часов и условий завтрака; сценарий применяет набор только к нетронутому,
 *     не затирает данные владельца и не возвращает очищенные им позиции.
 * Часть Б — HTTP на `next dev`: доступ (401/403/400/404/409), часы (два поля, лимиты, публичное отображение как обычный текст,
 * конфликт и третья запись), меню (загрузка, замена, неудачная замена, удаление, адрес, ETag/304, inline и скачивание, 0/1/2/3 карточки),
 * отделение от /guests и /admin/legal, карточка на /about, админская страница с короткими текстами.
 *
 * Падение — код 1. Обязательна при правке lib/restaurant*.ts, lib/db/restaurant*.ts, config/restaurant.config.ts,
 * components/restaurant/**, components/admin/restaurant/**, app/(site)/restaurant/**, app/admin/(protected)/restaurant/**,
 * /api/admin/restaurant/**, записи ресторана в DEPARTMENT_CONTACT_REFERENCES, RoomLightbox и карточки ресторана на /about.
 */

const SKIP_HTTP = process.argv.includes("--skip-http");
const IS_WORKER = process.argv.some((a) => a.startsWith("--worker="));
const WORK = IS_WORKER ? os.tmpdir() : fs.mkdtempSync(path.join(os.tmpdir(), "panorama-restaurant-"));
const DIST_DIR = path.join("tmp", "restaurant-check", "next");
const BIN = path.join(process.cwd(), "node_modules", ".bin");
const SCHEMA = fs.readFileSync(path.join(process.cwd(), "lib/db/schema.sql"), "utf-8");
const ADMIN = { email: "restaurant-check@example.com", password: randomBytes(12).toString("hex") };

const failures: string[] = [];
function check(name: string, ok: boolean, detail = ""): void {
  console.log(`  ${ok ? "✓" : "✗"} ${name}${ok || !detail ? "" : ` — ${detail}`}`);
  if (!ok) failures.push(detail ? `${name}: ${detail}` : name);
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const sha = (data: Buffer) => createHash("sha256").update(data).digest("hex");
const pdf = (label: string, pad = 0) => makeDemoPdf(label, { padBytes: pad });
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const read = (file: string) => fs.readFileSync(file, "utf8");
const stripComments = (source: string) => source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

function env(dbPath: string, extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  return {
    ...process.env,
    DATABASE_PATH: dbPath,
    MEDIA_DIR: path.join(path.dirname(dbPath), "media"),
    ADMIN_EMAIL: ADMIN.email,
    ADMIN_PASSWORD: ADMIN.password,
    SESSION_SECRET: randomBytes(32).toString("base64"),
    ADMIN_EMAIL_TO: "restaurant-check@example.com",
    MAIL_PREVIEW_DIR: path.join(WORK, "mail"),
    SMTP_HOST: "smtp.restaurant-check.invalid",
    SMTP_USER: "restaurant-check",
    SMTP_PASS: "restaurant-check",
    BOOKING_MODE: "pending",
    PANORAMA_CHECK_DIST_DIR: DIST_DIR,
    ...extra,
  };
}

/** Новая база со схемой (без инициализации сайта): для модулей записи, принимающих соединение */
function openRaw(name: string): Database.Database {
  const file = path.join(WORK, name);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new Database(file, { timeout: 20_000 });
  db.pragma("journal_mode = WAL");
  db.exec(SCHEMA);
  return db;
}

/** Новая «папка отеля», созданная настоящей инициализацией сайта (схема, услуги, администратор, переходы) */
function initSite(name: string): string {
  const dbPath = path.join(WORK, name, "data", "hotel.db");
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const run = spawnSync(path.join(BIN, "tsx"), ["scripts/ensure-admin.ts"], { env: env(dbPath), encoding: "utf-8" });
  if (run.status !== 0) throw new Error(`ensure-admin упал:\n${run.stdout}${run.stderr}`);
  return dbPath;
}

function readDb<T>(dbPath: string, readFn: (db: Database.Database) => T): T {
  const db = new Database(dbPath, { readonly: true, fileMustExist: true });
  try {
    return readFn(db);
  } finally {
    db.close();
  }
}

// ── Помощники ─────────────────────────────────────────────────────────────────────────────────

/** Прежняя структурная неделя — только для проверки переноса (lib/restaurantSchedule.ts, legacyHoursText) */
const hours = (opens: string, closes: string): DayValue => ({ state: "hours", opens, closes });
const CLOSED: DayValue = { state: "closed" };
const ALL_DAY: DayValue = { state: "all_day" };
const uniform = (day: DayValue | null): WeekSchedule => Array.from({ length: 7 }, () => day);
const weekOf = (days: Record<number, DayValue>): WeekSchedule => {
  const week = emptyWeek();
  for (const [index, day] of Object.entries(days)) week[Number(index)] = day;
  return week;
};

// ── Исполнители для гонок ─────────────────────────────────────────────────────────────────────

/** Процесс-исполнитель: одно действие над базой, результат — одна строка JSON в stdout */
async function runWorker(task: string, dbPath: string, arg: Record<string, unknown>): Promise<void> {
  if (task === "open") {
    // Полная инициализация сайта, как при первом запросе: миграции, переходы
    process.env.DATABASE_PATH = dbPath;
    const { db } = await import("@/lib/db");
    console.log(JSON.stringify({ ok: true, tables: (db.prepare("SELECT COUNT(*) FROM sqlite_master WHERE type = 'table'").pluck().get() as number) }));
    return;
  }
  const db = new Database(dbPath, { timeout: 30_000 });
  try {
    let result: unknown;
    if (task === "hours") {
      result = replaceHours(db, arg.input as Parameters<typeof replaceHours>[1], String(arg.version));
    } else if (task === "put") {
      const content = pdf(String(arg.label));
      result = putMenuFile(db, arg.slot as RestaurantMenuSlot, Number(arg.revision), { content, sha256: sha(content) });
    } else if (task === "delete") {
      result = deleteMenuFile(db, arg.slot as RestaurantMenuSlot, Number(arg.revision));
    }
    console.log(JSON.stringify(result, (key, value) => (key === "content" ? undefined : value)));
  } catch (error) {
    console.log(JSON.stringify({ crashed: String(error) }));
  } finally {
    db.close();
  }
}

function worker(task: string, dbPath: string, arg: Record<string, unknown> = {}): Promise<Record<string, unknown>> {
  return new Promise((resolve) => {
    const child = spawn(path.join(BIN, "tsx"), [__filename, `--worker=${task}`, `--db=${dbPath}`, `--arg=${JSON.stringify(arg)}`], { env: env(dbPath) });
    let out = "";
    let err = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err += d));
    child.on("close", (code) => {
      const line = out.trim().split("\n").filter((l) => l.startsWith("{")).pop();
      try {
        resolve({ ...(JSON.parse(line ?? "{}") as Record<string, unknown>), exit: code });
      } catch {
        resolve({ crashed: `${out}${err}`.slice(-500), exit: code });
      }
    });
  });
}

// ── Часть А ───────────────────────────────────────────────────────────────────────────────────

function partHoursLogic(): void {
  console.log("\n1. Часы — обычный текст: нормализация, лимит 80, перенос прежних расписаний в текст (чистые функции):");
  check("нормализация: переводы строк, табуляция и повторные пробелы — одним пробелом, края обрезаны; тире, цифры и регистр не меняются", normalizeHoursText("  Ежедневно\n07:30–23:00\t ") === "Ежедневно 07:30–23:00" && normalizeHoursText("Пн–Пт   9:00-18:00") === "Пн–Пт 9:00-18:00" && normalizeHoursText("ЕжеДневно 7:30") === "ЕжеДневно 7:30");
  check("управляющие и направляющие символы заменяются пробелом; пустой ввод и ввод из пробелов — пустая строка", normalizeHoursText("a‮b\u0007c") === "a b c" && normalizeHoursText("   ") === "" && normalizeHoursText("") === "");
  check("длина считается в символах, а не в байтах и не в UTF-16: кириллица и эмодзи — по одному", hoursLength("Ежедневно") === 9 && hoursLength("😀😀") === 2 && hoursLength("") === 0);
  const eighty = "а".repeat(HOURS_MAX);
  check(`лимит ${HOURS_MAX}: ровно ${HOURS_MAX} проходят, ${HOURS_MAX + 1} — отказ; пустое значение допустимо; текст отказа понятен`, checkHoursField(eighty, "").ok && !checkHoursField(`${eighty}б`, "").ok && checkHoursField("", "Ежедневно 07:30–23:00").ok && checkHoursField("   ", "").ok && HOURS_ERROR_TEXT === "Не больше 80 символов.");
  check("лимит считается ПОСЛЕ нормализации: 80 символов с лишними пробелами и переводами строк проходят", checkHoursField(`  ${eighty.slice(0, 40)}\n\n  ${eighty.slice(0, 39)}  `, "").ok);
  const weirdAccepted = ["25:99 когда угодно", "Закрыто на ремонт", "По записи", "<b>жирный</b> & «кавычки»", "0000000"];
  check("текст НЕ интерпретируется как время или расписание: любое значение в пределах лимита принимается как есть", weirdAccepted.every((text) => { const r = checkHoursField(text, ""); return r.ok && r.value === normalizeHoursText(text); }));
  const longStored = `Пн, Вт 12:00–23:00; ${"а".repeat(90)}`;
  check("перенесённое длинное значение: неизменённое проходит при любой длине (и с лишними пробелами по краям), изменённое длиннее 80 — отказ, изменённое до 80 и короче — проходит", isOverLimit(longStored) && !isOverLimit(eighty) && checkHoursField(longStored, longStored).ok && checkHoursField(`  ${longStored}  `, longStored).ok && !checkHoursField(`${longStored}!`, longStored).ok && checkHoursField("Ежедневно 07:30–23:00", longStored).ok);
  check("подсказки в полях — как в задании", HOURS_PLACEHOLDERS.restaurant === "Ежедневно 07:30–23:00" && HOURS_PLACEHOLDERS.breakfast === "Ежедневно 07:30–11:00");

  // Перенос прежних структурных расписаний в текст (смысл сохраняется)
  const nb = (value: string) => value.replace(/ /g, " ");
  const daily = uniform(hours("07:30", "23:00"));
  check("перенос: пустая неделя — пустая строка; не указанный день ни во что не превращается", legacyHoursText(emptyWeek()) === "" && legacyHoursText(weekOf({ 0: hours("09:00", "18:00"), 1: hours("09:00", "18:00"), 2: hours("09:00", "18:00"), 3: hours("09:00", "18:00"), 4: hours("09:00", "18:00") })) === "Пн–Пт 09:00–18:00");
  check("перенос: каждый день — «Ежедневно 07:30–23:00»; в отдельные дни слова «ежедневно» нет", nb(legacyHoursText(daily)) === "Ежедневно 07:30–23:00" && !/Ежедневно/.test(legacyHoursText(weekOf({ 5: hours("08:00", "12:00"), 6: hours("08:00", "12:00") }))) && legacyHoursText(weekOf({ 5: hours("08:00", "12:00"), 6: hours("08:00", "12:00") })) === "Сб, Вс 08:00–12:00");
  const weekly = weekOf({ 0: hours("12:00", "23:00"), 1: hours("12:00", "23:00"), 2: hours("12:00", "23:00"), 3: hours("12:00", "23:00"), 4: hours("12:00", "01:00"), 5: hours("12:00", "01:00"), 6: CLOSED });
  check("перенос: по дням — группы дней, выходной словом, закрытие на следующие сутки названо словами", legacyHoursText(weekly) === "Пн–Чт 12:00–23:00; Пт, Сб 12:00–01:00 (до 01:00 следующего дня); Вс — выходной", legacyHoursText(weekly));
  check("перенос: ночной интервал на каждый день и закрытие ровно в 00:00 — «следующего дня» сказано", legacyHoursText(uniform(hours("18:00", "02:00"))) === "Ежедневно 18:00–02:00 (до 02:00 следующего дня)" && legacyHoursText(uniform(hours("18:00", "00:00"))) === "Ежедневно 18:00–00:00 (до 00:00 следующего дня)");
  check("перенос: круглосуточно и выходной различаются между собой и от «не указано»", legacyHoursText(uniform(ALL_DAY)) === "Круглосуточно" && legacyHoursText(weekOf({ 0: ALL_DAY, 1: ALL_DAY, 2: ALL_DAY, 3: ALL_DAY, 4: ALL_DAY })) === "Пн–Пт круглосуточно" && legacyHoursText(weekOf({ 6: CLOSED })) === "Вс — выходной" && legacyHoursText(uniform(CLOSED)) === "Выходной ежедневно");
  const heavy = weekOf({ 0: hours("12:00", "23:00"), 1: hours("12:00", "23:00"), 2: hours("10:00", "22:00"), 3: hours("12:00", "01:00"), 4: hours("12:00", "01:00"), 5: hours("14:00", "02:00"), 6: CLOSED });
  check(`перенос: точное представление может быть длиннее ${HOURS_MAX} символов — оно не обрезается (содержит каждый день и каждую пометку «следующего дня»)`, hoursLength(legacyHoursText(heavy)) > HOURS_MAX && /Пн, Вт 12:00–23:00/.test(legacyHoursText(heavy)) && /Ср 10:00–22:00/.test(legacyHoursText(heavy)) && /Чт, Пт 12:00–01:00 \(до 01:00 следующего дня\)/.test(legacyHoursText(heavy)) && /Сб 14:00–02:00 \(до 02:00 следующего дня\)/.test(legacyHoursText(heavy)) && /Вс — выходной/.test(legacyHoursText(heavy)), legacyHoursText(heavy));
}

function partConstraints(): void {
  console.log("\n2. Ограничения таблиц:");
  const db = openRaw("a-constraints.db");
  const run = (sql: string, ...args: unknown[]): "OK" | "REJ" => {
    try {
      db.prepare(sql).run(...args);
      return "OK";
    } catch (error) {
      return /CHECK|constraint|UNIQUE/i.test(String(error)) ? "REJ" : "OK";
    }
  };
  const H = "INSERT INTO restaurant_hours (id, restaurant, breakfast, revision) VALUES (?, ?, ?, ?)";
  check("часы: строка одна (id = 1), версия не отрицательная; пустые значения допустимы", run(H, 2, "", "", 0) === "REJ" && run(H, 1, "", "", -1) === "REJ" && run(H, 1, "", "", 0) === "OK");
  check("часы — одна строка: перевод строки (LF или CR) в любом из двух полей отказывается", run("UPDATE restaurant_hours SET restaurant = ? WHERE id = 1", "a\nb") === "REJ" && run("UPDATE restaurant_hours SET breakfast = ? WHERE id = 1", "a\rb") === "REJ" && run("UPDATE restaurant_hours SET restaurant = ?, breakfast = ? WHERE id = 1", "Ежедневно 07:30–23:00", "Ежедневно 07:30–11:00") === "OK");
  check("лимит 80 держит код, а не схема: перенесённое длинное значение схема принимает (его не обрезать)", run("UPDATE restaurant_hours SET restaurant = ? WHERE id = 1", "а".repeat(200)) === "OK");

  const M = "INSERT INTO restaurant_menu_slots (slot, content, bytes, sha256) VALUES (?, ?, ?, ?)";
  const hash = "a".repeat(64);
  check("позиция с файлом: bytes = фактическая длина BLOB, хэш из 64 hex-символов — принято", run(M, "main", Buffer.from("%PDF-1234"), 9, hash) === "OK");
  check("bytes больше или меньше длины BLOB — отказ (не только «положительный размер»)", run(M, "bar", Buffer.from("%PDF-1234"), 10, hash) === "REJ" && run(M, "bar", Buffer.from("%PDF-1234"), 8, hash) === "REJ" && run(M, "bar", Buffer.from("%PDF-1234"), 1, hash) === "REJ");
  check("нулевой размер, пустой BLOB, хэш короткий, заглавный или не hex — отказ", run(M, "bar", Buffer.from("%PDF-1234"), 0, hash) === "REJ" && run(M, "bar", Buffer.alloc(0), 0, hash) === "REJ" && run(M, "bar", Buffer.from("x"), 1, "abc") === "REJ" && run(M, "bar", Buffer.from("x"), 1, "A".repeat(64)) === "REJ" && run(M, "bar", Buffer.from("x"), 1, "g".repeat(64)) === "REJ");
  check("файл без размера или без хэша, размер или хэш без файла — отказ; пустая позиция (всё NULL) — принято", run(M, "bar", Buffer.from("x"), null, hash) === "REJ" && run(M, "bar", Buffer.from("x"), 1, null) === "REJ" && run(M, "bar", null, 9, null) === "REJ" && run(M, "bar", null, null, hash) === "REJ" && run(M, "bar", null, null, null) === "OK");
  check("чужая позиция меню — отказ; версия не отрицательная", run(M, "dessert", null, null, null) === "REJ" && run("UPDATE restaurant_menu_slots SET revision = -1 WHERE slot = 'bar'") === "REJ");
  db.close();
}

const fp = (db: Database.Database) => createHash("sha1").update(JSON.stringify(db.prepare("SELECT * FROM restaurant_hours").raw().all())).digest("hex");

async function partHoursWrite(): Promise<void> {
  console.log("\n3. Запись часов: два поля, лимит, версия, stale, третья запись, гонки:");
  const db = openRaw("a-hours.db");
  const rows = () => db.prepare("SELECT COUNT(*) FROM restaurant_hours").pluck().get() as number;
  const start = readHours(db);
  check("пустая база: версия «0», оба поля пусты, строки нет", start.version === "0" && start.restaurant === "" && start.breakfast === "" && rows() === 0);
  const noop0 = replaceHours(db, { restaurant: "", breakfast: "   " }, "0");
  check("пустые значения в пустой базе строку не создают и версию не растят (пустая база расписаний не получает)", noop0.ok && noop0.version === "0" && rows() === 0);

  const A = { restaurant: "  Ежедневно\\n07:30–23:00 ".replace("\\n", "\n"), breakfast: "Ежедневно 07:30–11:00" };
  const saved = replaceHours(db, A, "0");
  check("первое сохранение двух полей: версия «1», текст нормализован (одна строка), оба поля прочитаны", saved.ok && saved.version === "1" && saved.restaurant === "Ежедневно 07:30–23:00" && saved.breakfast === "Ежедневно 07:30–11:00" && rows() === 1);
  const noop = replaceHours(db, { restaurant: "Ежедневно 07:30–23:00", breakfast: "Ежедневно   07:30–11:00" }, "1");
  check("то же содержимое (с лишними пробелами) — успех без роста версии", noop.ok && noop.version === "1");
  const before = fp(db);
  const stale = replaceHours(db, { restaurant: "Пн–Пт 09:00–18:00" }, "0");
  check("устаревшая версия — `stale`, ответ несёт актуальные значения, в базе ничего не изменилось", !stale.ok && stale.error === "stale" && stale.version === "1" && stale.restaurant === "Ежедневно 07:30–23:00" && fp(db) === before);

  const B = { restaurant: "Пн–Пт 12:00–22:00", breakfast: A.breakfast };
  const savedB = replaceHours(db, B, "1");
  const backToA = replaceHours(db, A, savedB.ok ? savedB.version : "x");
  check("A → B → A: значения прежние, а версия новая («3»), не «1»; вкладка на версии «1» устарела", savedB.ok && savedB.version === "2" && backToA.ok && backToA.version === "3" && readHours(db).restaurant === "Ежедневно 07:30–23:00" && !replaceHours(db, B, "1").ok);

  const beforeLong = fp(db);
  const tooLong = replaceHours(db, { restaurant: "а".repeat(81) }, "3");
  check("81 символ — `invalid_fields` по полю, ничего не записано, версия «3»", !tooLong.ok && tooLong.error === "invalid_fields" && tooLong.fields.restaurant === "too_long" && tooLong.version === "3" && fp(db) === beforeLong);
  const atomic = replaceHours(db, { restaurant: "Ежедневно 08:00–20:00", breakfast: "б".repeat(81) }, "3");
  check("верное поле ресторана и слишком длинное поле завтрака — не записано НИ ОДНО поле (атомарность)", !atomic.ok && atomic.error === "invalid_fields" && atomic.fields.breakfast === "too_long" && fp(db) === beforeLong);
  const exact = replaceHours(db, { restaurant: "а".repeat(80) }, "3");
  check("ровно 80 символов — сохраняется", exact.ok && exact.restaurant === "а".repeat(80) && exact.version === "4");

  const onlyRestaurant = replaceHours(db, { restaurant: "Ежедневно 08:00–20:00" }, "4");
  check("поле, которого нет в запросе (завтрак), не трогается", onlyRestaurant.ok && onlyRestaurant.breakfast === "Ежедневно 07:30–11:00" && onlyRestaurant.restaurant === "Ежедневно 08:00–20:00");
  const cleared = replaceHours(db, { breakfast: "" }, onlyRestaurant.ok ? onlyRestaurant.version : "x");
  check("очистка поля — запись с ростом версии; ресторан не тронут; строка остаётся", cleared.ok && cleared.breakfast === "" && cleared.restaurant === "Ежедневно 08:00–20:00" && cleared.version === "6" && rows() === 1);
  const text = replaceHours(db, { restaurant: "Пн–Чт 12:00–23:00; Пт, Сб 12:00–01:00 (до 01:00 следующего дня); Вс — выходной" }, "6");
  check("длинная строка с несколькими частями в пределах лимита сохраняется как есть (текст не разбирается)", text.ok && text.restaurant === "Пн–Чт 12:00–23:00; Пт, Сб 12:00–01:00 (до 01:00 следующего дня); Вс — выходной");

  // Перенесённое длинное значение: схема его принимает, запись не обрезает и не мешает сохранить соседнее поле
  const long = "Пн, Вт 12:00–23:00; Ср 10:00–22:00; Чт, Пт 12:00–01:00 (до 01:00 следующего дня); Сб 14:00–02:00 (до 02:00 следующего дня); Вс — выходной";
  db.prepare("UPDATE restaurant_hours SET restaurant = ?, revision = revision + 1 WHERE id = 1").run(long);
  const version = readHours(db).version;
  const neighbour = replaceHours(db, { restaurant: long, breakfast: "Ежедневно 07:30–11:00" }, version);
  check("длинное перенесённое значение сохраняется целиком (не обрезано) и не мешает сохранить соседнее поле", neighbour.ok && neighbour.restaurant === long && neighbour.breakfast === "Ежедневно 07:30–11:00" && hoursLength(long) > HOURS_MAX);
  const editedLong = replaceHours(db, { restaurant: `${long}!` }, neighbour.ok ? neighbour.version : "x");
  const shortened = replaceHours(db, { restaurant: "Пн–Пт 12:00–22:00" }, neighbour.ok ? neighbour.version : "x");
  check("при редактировании длинного значения действует обычный лимит: изменённое длиннее 80 — отказ, сокращённое — проходит", !editedLong.ok && editedLong.error === "invalid_fields" && shortened.ok && shortened.restaurant === "Пн–Пт 12:00–22:00");

  // Три вкладки: конфликт не затирает данные, замена по версии из ответа проверяется заново
  const v0 = readHours(db).version;
  const tabB = replaceHours(db, { restaurant: "Ежедневно 10:00–22:00" }, v0);
  const tabAConflict = replaceHours(db, { restaurant: "Мой вариант" }, v0);
  check("вкладка A открыта на версии v0, вкладка B уже записала: A получает `stale` с актуальными значениями; сохранённое B не затёрто", tabB.ok && !tabAConflict.ok && tabAConflict.error === "stale" && tabAConflict.restaurant === "Ежедневно 10:00–22:00" && readHours(db).restaurant === "Ежедневно 10:00–22:00");
  const versionSeenByA = tabAConflict.version;
  const tabC = replaceHours(db, { restaurant: "Ежедневно 11:00–21:00" }, versionSeenByA);
  const replaceAfterThird = replaceHours(db, { restaurant: "Мой вариант" }, versionSeenByA);
  check("ТРЕТЬЯ запись между конфликтом и заменой: замена по версии из ответа отказывает (`stale`) с новым состоянием, ничего не затирает", tabC.ok && !replaceAfterThird.ok && replaceAfterThird.error === "stale" && replaceAfterThird.restaurant === "Ежедневно 11:00–21:00" && readHours(db).restaurant === "Ежедневно 11:00–21:00");
  const replaceOk = replaceHours(db, { restaurant: "Мой вариант" }, replaceAfterThird.version);
  check("замена по самой свежей версии проходит", replaceOk.ok && replaceOk.restaurant === "Мой вариант");
  db.close();

  // Гонки в разных процессах
  const file = path.join(WORK, "a-hours-race", "hotel.db");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const raceDb = new Database(file);
  raceDb.pragma("journal_mode = WAL");
  raceDb.exec(SCHEMA);
  raceDb.close();
  const two = await Promise.all([
    worker("hours", file, { version: "0", input: { restaurant: "Ежедневно 08:00–20:00" } }),
    worker("hours", file, { version: "0", input: { restaurant: "Ежедневно 09:00–21:00" } }),
  ]);
  check("две записи с одной версией в разных процессах: одна проходит, вторая — stale", two.filter((r) => r.ok === true).length === 1 && two.filter((r) => r.error === "stale").length === 1 && two.every((r) => !r.crashed), JSON.stringify(two));
  const eight = await Promise.all(Array.from({ length: 8 }, (_, i) => worker("hours", file, { version: "1", input: { restaurant: `Ежедневно 0${i}:00–23:00` } })));
  check("восемь записей с одной версией разом: ровно одна проходит, версия выросла на единицу", eight.filter((r) => r.ok === true).length === 1 && eight.filter((r) => r.error === "stale").length === 7 && readDb(file, (d) => d.prepare("SELECT revision FROM restaurant_hours").pluck().get()) === 2, JSON.stringify(eight.map((r) => r.ok ?? r.error ?? r.crashed)));
}

async function partMenuWrite(): Promise<void> {
  console.log("\n4. Запись меню: версии, stale, неудачная замена, гонки:");
  const db = openRaw("a-menu.db");
  const start = readMenuSlots(db);
  check("пустая база: три позиции фиксированы, версия 0, файлов нет", same(start.map((s) => s.slot), [...RESTAURANT_MENU_SLOTS]) && start.every((s) => s.revision === 0 && s.bytes === null) && readMenuHead(db, "main") === null && readMenuFile(db, "main") === null);
  const x = pdf("main-1", 3000);
  const put1 = putMenuFile(db, "main", 0, { content: x, sha256: sha(x) });
  check("загрузка в пустую позицию (версия 0): версия 1, размер — фактическая длина, хэш и содержимое прочитаны", put1.ok && put1.state.revision === 1 && put1.state.bytes === x.length && readMenuHead(db, "main")?.sha256 === sha(x) && readMenuFile(db, "main")!.content.equals(x));
  const again = putMenuFile(db, "main", 0, { content: pdf("other"), sha256: "b".repeat(64) });
  check("повторная «загрузка в пустую» на старой версии 0 — stale, файл прежний", !again.ok && again.error === "stale" && again.state.revision === 1 && readMenuFile(db, "main")!.content.equals(x));
  const y = pdf("main-2", 9000);
  const put2 = putMenuFile(db, "main", 1, { content: y, sha256: sha(y) });
  check("замена: версия 2, файл новый, размер новый; адрес позиции от версии не зависит", put2.ok && put2.state.revision === 2 && readMenuFile(db, "main")!.content.equals(y) && menuUrl("main") === "/restaurant/menu/main.pdf");
  const del = deleteMenuFile(db, "main", 2);
  check("удаление: версия растёт до 3, файла нет, строка и счётчик остались", del.ok && del.state.revision === 3 && del.state.bytes === null && readMenuFile(db, "main") === null && readMenuHead(db, "main") === null && readMenuSlot(db, "main").revision === 3);
  const delAgain = deleteMenuFile(db, "main", 3);
  check("удалять нечего — `empty`, версия не растёт", !delAgain.ok && delAgain.error === "empty" && readMenuSlot(db, "main").revision === 3);
  const staleDelete = deleteMenuFile(db, "main", 2);
  check("удаление по старой версии — stale", !staleDelete.ok && staleDelete.error === "stale");
  const z = pdf("main-3", 500);
  const afterDelete0 = putMenuFile(db, "main", 0, { content: z, sha256: sha(z) });
  const afterDelete1 = putMenuFile(db, "main", 1, { content: z, sha256: sha(z) });
  check("ВЕРСИЯ НЕ ОТКАТЫВАЕТСЯ после удаления: вкладки на версиях 0, 1 и 2 получают stale", !afterDelete0.ok && !afterDelete1.ok && afterDelete0.error === "stale" && afterDelete1.error === "stale" && readMenuFile(db, "main") === null);
  const reup = putMenuFile(db, "main", 3, { content: z, sha256: sha(z) });
  check("загрузка по актуальной версии 3 — версия 4 (не 1), и вкладка со старым файлом версии 1 заменить его уже не сможет", reup.ok && reup.state.revision === 4 && !putMenuFile(db, "main", 1, { content: y, sha256: sha(y) }).ok);

  // Сбой записи не трогает прежний файл
  const before = readMenuFile(db, "main")!;
  let threw = false;
  try {
    putMenuFile(db, "main", 4, { content: Buffer.alloc(0), sha256: "c".repeat(64) });
  } catch {
    threw = true;
  }
  const afterFail = readMenuFile(db, "main")!;
  check("сбой записи (пустой файл не проходит ограничение таблицы): исключение, прежний PDF и версия на месте", threw && afterFail.content.equals(before.content) && afterFail.sha256 === before.sha256 && readMenuSlot(db, "main").revision === 4);

  // Независимость позиций и от «Гостям»
  const other = pdf("bar", 100);
  putMenuFile(db, "bar", 0, { content: other, sha256: sha(other) });
  check("позиции независимы: загрузка «Барной карты» не меняет версию «Основного меню»", readMenuSlot(db, "main").revision === 4 && readMenuSlot(db, "bar").revision === 1 && readMenuSlot(db, "breakfast").revision === 0);
  db.close();

  // Гонки
  const file = path.join(WORK, "a-menu-race", "hotel.db");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const raceDb = new Database(file);
  raceDb.pragma("journal_mode = WAL");
  raceDb.exec(SCHEMA);
  raceDb.close();
  const two = await Promise.all([worker("put", file, { slot: "main", revision: 0, label: "a" }), worker("put", file, { slot: "main", revision: 0, label: "b" })]);
  check("две загрузки в пустую позицию с одной версией в разных процессах: одна проходит, вторая — stale", two.filter((r) => r.ok === true).length === 1 && two.filter((r) => r.error === "stale").length === 1 && two.every((r) => !r.crashed), JSON.stringify(two));
  const dueling = await Promise.all([worker("put", file, { slot: "main", revision: 1, label: "c" }), worker("delete", file, { slot: "main", revision: 1 })]);
  const slotNow = readDb(file, (d) => d.prepare("SELECT revision, bytes FROM restaurant_menu_slots WHERE slot = 'main'").get() as { revision: number; bytes: number | null });
  check("замена против удаления на одной версии: проходит ровно одна, версия 2", dueling.filter((r) => r.ok === true).length === 1 && dueling.filter((r) => r.error === "stale").length === 1 && slotNow.revision === 2, JSON.stringify([dueling, slotNow]));
  const eight = await Promise.all(Array.from({ length: 8 }, (_, i) => worker("put", file, { slot: "bar", revision: 0, label: `bar-${i}` })));
  check("восемь загрузок разом в одну позицию: ровно одна проходит", eight.filter((r) => r.ok === true).length === 1 && eight.filter((r) => r.error === "stale").length === 7);
}

// ── Страница ──────────────────────────────────────────────────────────────────────────────────

const HOTEL = { phone: "+7 900 000-00-00", email: "info@example.com", telegram: "panorama_hotel", whatsapp: "+79000000000" };
const channelsFor = (lookup: DepartmentContactLookup, hotel: Parameters<typeof resolveDepartmentChannels>[1] = HOTEL) => resolveDepartmentChannels(lookup, hotel);
const NOT_ASSIGNED: DepartmentContactLookup = { status: "not_assigned" };

const clone = (): RestaurantPageConfig => structuredClone(restaurantConfig);
const input = (patch: Partial<RestaurantViewInput> = {}, config: RestaurantPageConfig = restaurantConfig): RestaurantViewInput => ({
  config,
  restaurantHours: "Ежедневно 07:30–23:00",
  breakfastHours: "Ежедневно 07:30–11:00",
  menu: [{ slot: "main", bytes: 4200 }],
  channels: channelsFor(NOT_ASSIGNED),
  servicesHref: "/services",
  breakfastBookable: true,
  ...patch,
});
const img = (src: string) => ({ src, alt: `Кадр ${src}` });

function partPage(): void {
  console.log("\n5. Страница: условия показа блоков, канал связи, «другие отели», галерея, единый источник:");
  const full = buildRestaurantView(input({ menu: [{ slot: "main", bytes: 4_400_000 }, { slot: "breakfast", bytes: 3_100_000 }, { slot: "bar", bytes: 2_900_000 }] }));
  check("полный набор: Hero, «О ресторане», завтрак, меню, галерея, общий блок связи; секции «Перед визитом» нет", Boolean(full.about && full.breakfast && full.menu && full.gallery && full.contact) && !("beforeVisit" in full) && full.hero.menuButtonLabel === "Посмотреть меню" && full.hero.cta?.label === "Забронировать стол");
  check("меню: три позиции в порядке студии, адреса стабильные, размер — фактический", same(full.menu!.items.map((i) => [i.slot, i.href, i.downloadHref, i.sizeText]), [["main", "/restaurant/menu/main.pdf", "/restaurant/menu/main.pdf?download=1", formatDocumentSize(4_400_000)], ["breakfast", "/restaurant/menu/breakfast.pdf", "/restaurant/menu/breakfast.pdf?download=1", formatDocumentSize(3_100_000)], ["bar", "/restaurant/menu/bar.pdf", "/restaurant/menu/bar.pdf?download=1", formatDocumentSize(2_900_000)]]));
  const none = buildRestaurantView(input({ menu: [] }));
  check("нет PDF: нет секции меню и кнопки «Посмотреть меню», но ресторан остаётся (Hero, О ресторане, завтрак, галерея, блок связи)", none.menu === null && none.hero.menuButtonLabel === null && Boolean(none.about && none.breakfast && none.gallery && none.contact));
  const one = buildRestaurantView(input({ menu: [{ slot: "bar", bytes: 100 }] }));
  check("загружена одна позиция — показывается она одна, кнопка меню есть", one.menu?.items.length === 1 && one.menu.items[0]!.slot === "bar" && one.hero.menuButtonLabel !== null);
  const two = buildRestaurantView(input({ menu: [{ slot: "bar", bytes: 100 }, { slot: "main", bytes: 200 }] }));
  check("загружены две позиции — две карточки в порядке студии (основное меню, затем барная карта), кнопка меню есть", two.menu?.items.length === 2 && same(two.menu.items.map((i) => i.slot), ["main", "bar"]) && two.hero.menuButtonLabel !== null);
  check("раскладка меню по фактическому числу PDF: 0 — меню нет; 1 — одна широкая карточка; 2 — две равные колонки; 3 — три; пустых колонок никогда нет", menuColumns(0) === null && menuColumns(1) === 1 && menuColumns(2) === 2 && menuColumns(3) === 3 && [none, one, two, full].every((view) => view.menu === null || menuColumns(view.menu.items.length)! <= view.menu.items.length) && menuColumns(4) === 3);
  const cfgSlots = clone();
  cfgSlots.menu.items = [{ slot: "main", label: "Основное меню" }];
  const disabledSlot = buildRestaurantView(input({ menu: [{ slot: "main", bytes: 10 }, { slot: "bar", bytes: 10 }] }, cfgSlots));
  check("позиция, которую студия отключила, не показывается, даже если файл есть (файл не удаляется)", disabledSlot.menu?.items.length === 1 && disabledSlot.menu.items[0]!.slot === "main");
  const noMenuCfg = clone();
  noMenuCfg.menu.items = [];
  check("студия отключила все позиции меню — меню и кнопки нет", buildRestaurantView(input({ menu: [{ slot: "main", bytes: 10 }] }, noMenuCfg)).menu === null);

  // Часы — обычный текст владельца
  const hoursOn = buildRestaurantView(input());
  check("Hero: один статичный факт — текст поля «Часы работы ресторана» как есть; фактов завтрака и расположения в Hero нет", hoursOn.hero.hours === "Ежедневно 07:30–23:00" && !("facts" in hoursOn.hero) && Object.keys(hoursOn.hero).sort().join() === "cta,eyebrow,heading,hours,image,intro,menuButtonLabel");
  check("вторичных подписей нет ни в Hero, ни в завтраке: «Время работы», «Завтрак, ежедневно», «Расположение», «Время завтрака», «Формат подачи», «Добавляется к заявке на номер», «В здании отеля»", !/Время работы|Завтрак, ежедневно|Расположение|Время завтрака|Формат подачи|Добавляется к заявке|В здании отеля/.test(JSON.stringify([hoursOn.hero, hoursOn.breakfast])));
  const noHours = buildRestaurantView(input({ restaurantHours: "", breakfastHours: "" }));
  check("поля часов пусты: в Hero факта часов нет (null, значит и отступа нет); в блоке завтрака факта часов нет, остаются формат и условие", noHours.hero.hours === null && noHours.breakfast !== null && !noHours.breakfast.facts.some((f) => f.icon === "clock") && noHours.breakfast.facts.length === 2);
  const spaces = buildRestaurantView(input({ restaurantHours: "   ", breakfastHours: " " }));
  check("поля из одних пробелов считаются пустыми", spaces.hero.hours === null && !spaces.breakfast!.facts.some((f) => f.icon === "clock"));
  const longHours = "Пн, Вт 12:00–23:00; Ср 10:00–22:00; Чт, Пт 12:00–01:00 (до 01:00 следующего дня); Сб 14:00–02:00; Вс — выходной";
  check("длинное (перенесённое) значение выводится в Hero целиком, без обрезки; текст не интерпретируется и не переписывается", buildRestaurantView(input({ restaurantHours: longHours })).hero.hours === longHours && buildRestaurantView(input({ restaurantHours: "25:99 когда угодно" })).hero.hours === "25:99 когда угодно");
  const noBreakfastCfg = clone();
  noBreakfastCfg.breakfast = null;
  const noBreakfast = buildRestaurantView(input({}, noBreakfastCfg));
  check("студия отключила завтрак: нет блока завтрака — даже если часы завтрака сохранены; часы ресторана в Hero остаются", noBreakfast.breakfast === null && noBreakfast.hero.hours === "Ежедневно 07:30–23:00");
  const own = buildRestaurantView(input({ breakfastHours: "Пн–Пт 07:30–11:00, Сб–Вс 08:00–12:00" }));
  check("часы завтрака в блоке — текст поля как есть (без единого диапазона на неделю и без «раскрытия»)", own.breakfast!.facts[0]!.icon === "clock" && own.breakfast!.facts[0]!.text === "Пн–Пт 07:30–11:00, Сб–Вс 08:00–12:00");
  check("завтрак: три факта без подписей — часы из поля («Ежедневно 07:30–11:00»), «Шведский стол», условие; ссылка на «Услуги» при доступном разделе", same(full.breakfast!.facts.map((f) => [f.icon, f.text]), [["clock", "Ежедневно 07:30–11:00"], ["cup", "Шведский стол"], ["service", "Можно добавить к бронированию"]]) && full.breakfast!.servicesLink?.href === "/services" && full.breakfast!.servicesLink.label === "Стоимость и условия — в разделе «Услуги»" && buildRestaurantView(input({ servicesHref: null })).breakfast!.servicesLink === null);
  const notBookable = buildRestaurantView(input({ breakfastBookable: false }));
  check("услуга завтрака не выбирается в форме заявки: «Можно заказать дополнительно»; выбирается — «Можно добавить к бронированию»", notBookable.breakfast!.facts[2]!.text === "Можно заказать дополнительно" && full.breakfast!.facts[2]!.text === "Можно добавить к бронированию" && restaurantConfig.breakfast?.terms.serviceId === "breakfast");

  // Финальный блок и канал связи
  const contactTexts = siteConfig.contactBlocks.restaurant;
  check("блок связи: точные тексты «Планируете посетить ресторан?» / «Уточните часы работы, меню и другие вопросы перед посещением.»; бронирования столика не обещает; в настройке студии у блока нет ни текстов, ни фото", contactTexts.heading === "Планируете посетить ресторан?" && contactTexts.description === "Уточните часы работы, меню и другие вопросы перед посещением." && !/стол|бронир/i.test(contactTexts.heading + contactTexts.description) && !("cta" in restaurantConfig.contact));
  const messengerCfg = (key: "telegram" | "whatsapp") => {
    const config = clone();
    config.contact.action = { type: "messenger", key };
    return config;
  };
  const withPhone = buildRestaurantView(input());
  check("действие «звонок»: кнопка Hero — tel:; блок связи берёт тот же телефон и оба мессенджера отеля", withPhone.hero.cta?.href.startsWith("tel:") === true && withPhone.hero.cta.external === false && withPhone.contact?.phone?.value === HOTEL.phone && withPhone.hero.cta.href === withPhone.contact.phone.href && withPhone.contact.messengers.map((m) => m.key).join() === "telegram,whatsapp");
  const noPhone = buildRestaurantView(input({ channels: channelsFor(NOT_ASSIGNED, { ...HOTEL, phone: "" }) }));
  check("нет телефона: нет кнопки «Забронировать стол» и «Позвонить» в блоке связи, мессенджеры остаются; звонок НЕ заменяется почтой (почта есть)", noPhone.hero.cta === null && noPhone.contact?.phone === null && noPhone.contact.messengers.length === 2 && channelsFor(NOT_ASSIGNED, { ...HOTEL, phone: "" }).email !== null);
  check("нет телефона и мессенджеров: блока связи нет (подпись без действий ничего не даёт)", buildRestaurantView(input({ channels: channelsFor(NOT_ASSIGNED, { ...HOTEL, phone: "", telegram: null, whatsapp: null }) })).contact === null);
  const tg = buildRestaurantView(input({}, messengerCfg("telegram")));
  check("действие «Telegram»: внешняя ссылка t.me, новая вкладка", tg.hero.cta?.href === "https://t.me/panorama_hotel" && tg.hero.cta.external && tg.hero.cta.kind === "messenger" && tg.contact?.phone?.value === HOTEL.phone && tg.contact.messengers.some((m) => m.key === "telegram"));
  const noWa = buildRestaurantView(input({ channels: channelsFor(NOT_ASSIGNED, { ...HOTEL, whatsapp: null }) }, messengerCfg("whatsapp")));
  check("действие «WhatsApp», а его нет (телефон есть): кнопки нет — звонком не подменяется; блок связи остаётся (звонок и Telegram)", noWa.hero.cta === null && noWa.contact?.phone !== null && noWa.contact?.messengers.map((m) => m.key).join() === "telegram" && channelsFor(NOT_ASSIGNED, { ...HOTEL, whatsapp: null }).phone !== null);
  check("действие «Telegram», а есть только WhatsApp: кнопки нет — другим мессенджером не подменяется", buildRestaurantView(input({ channels: channelsFor(NOT_ASSIGNED, { ...HOTEL, telegram: null }) }, messengerCfg("telegram"))).hero.cta === null);
  check("пустая подпись кнопки — кнопки нет", resolveCtaButton({ type: "call" }, channelsFor(NOT_ASSIGNED), " ") === null);

  // Контакты подразделения
  const dept: DepartmentContactLookup = { status: "found", contact: { id: 7, name: "Ресторан", phone: "+7 900 111-22-33", email: "restaurant@example.com" } };
  const viaDept = buildRestaurantView(input({ channels: channelsFor(dept) }));
  check("подразделение найдено: телефон подразделения, а не основной", viaDept.hero.cta?.href === "tel:+79001112233" && viaDept.contact?.phone?.value === "+7 900 111-22-33" && viaDept.contact.phone.source === "department");
  const emailOnly: DepartmentContactLookup = { status: "found", contact: { id: 7, name: "Ресторан", phone: null, email: "restaurant@example.com" } };
  check("у подразделения только почта: звонок идёт на основной телефон отеля (почтой не подменяется)", buildRestaurantView(input({ channels: channelsFor(emailOnly) })).hero.cta?.href === "tel:+79000000000");
  check("подразделение не найдено (`missing`) и не назначено (`not_assigned`): основной телефон отеля; lookup передаётся", buildRestaurantView(input({ channels: channelsFor({ status: "missing", id: 99 }) })).hero.cta?.href === "tel:+79000000000" && channelsFor({ status: "missing", id: 99 }).lookup === "missing" && channelsFor(NOT_ASSIGNED).lookup === "not_assigned" && channelsFor(dept).lookup === "found");
  const leaky = { status: "found", contact: { id: 7, name: "Ресторан", phone: "+7 900 111-22-33", email: null, hours: "ЧАСЫ-ПОДРАЗДЕЛЕНИЯ-12:00" } } as unknown as DepartmentContactLookup;
  check("часы подразделения не попадают ни в результат resolver, ни на страницу", !JSON.stringify(channelsFor(leaky)).includes("ЧАСЫ-ПОДРАЗДЕЛЕНИЯ") && !JSON.stringify(buildRestaurantView(input({ channels: channelsFor(leaky) }))).includes("ЧАСЫ-ПОДРАЗДЕЛЕНИЯ"));
  const ref = DEPARTMENT_CONTACT_REFERENCES.find((r) => /Ресторан/.test(r.label));
  check("запись ресторана в реестре защиты удаления есть: `ids` из студийной настройки (общий реестр, число потребителей не закрепляется)", ref?.kind === "ids" && same(ref.ids(), restaurantDepartmentIds()) && restaurantConfig.contact.departmentId === null && same(restaurantDepartmentIds(), []));

  // Другие отели: другое число фото, длина текстов, набор позиций
  const other = clone();
  other.hero.image = undefined;
  other.about.image = undefined;
  other.about.paragraphs = ["Короткий текст."];
  other.breakfast!.image = undefined;
  other.gallery.images = [img("/images/x/1.png")];
  other.menu.items = [{ slot: "bar", label: "Карта напитков и очень длинное название позиции меню, которое должно переноситься, а не ломать карточку" }];
  other.hero.heading = "Ресторан с очень длинным названием «Панорамный зал у реки и вечерний бар»";
  const otherView = buildRestaurantView(input({ menu: [{ slot: "bar", bytes: 1 }] }, other));
  check("другой отель: нет фото Hero, «О ресторане» и завтрака — блоки без фото (заглушек нет); один кадр галереи; одна позиция меню; длинные тексты проходят; блок связи остаётся", otherView.hero.image === null && otherView.about?.image === null && otherView.breakfast?.image === null && otherView.contact !== null && otherView.gallery?.preview.length === 1 && otherView.menu?.items.length === 1 && otherView.hero.heading.length > 60);
  const tinyAbout = clone();
  tinyAbout.about.paragraphs = ["", " "];
  check("«О ресторане» без текста — блока нет", buildRestaurantView(input({}, tinyAbout)).about === null);

  // Галерея
  const many = (n: number) => Array.from({ length: n }, (_, i) => img(`/images/g/${i}.png`));
  const counts: [number, number, number, boolean][] = [[0, 0, 0, false], [1, 1, 1, false], [2, 2, 2, false], [3, 3, 3, false], [4, 4, 4, false], [5, 5, 5, false], [6, 5, 6, true], [30, 5, 30, true], [31, 5, 30, true]];
  check("галерея: 0 — секции нет; 1…5 — всё на странице без «Смотреть все»; больше пяти — пять превью и полный набор до 30", counts.every(([n, preview, all, more]) => {
    const view = resolveRestaurantGallery(many(n));
    return n === 0 ? view === null : view !== null && view.preview.length === preview && view.all.length === all && view.hasMore === more;
  }) && RESTAURANT_GALLERY_PREVIEW === 5 && RESTAURANT_GALLERY_MAX === 30);
  check("галерея: дубли по адресу, кадры без адреса или подписи отбрасываются", resolveRestaurantGallery([img("/a.png"), img("/a.png"), { src: "", alt: "x" }, { src: "/b.png", alt: " " }, img("/c.png")])?.all.length === 2);
  check("раскладка плиток: 1…5 кадров — по плитке на кадр, без пустых ячеек; 4–5 — раскладка /about; 0 и 6 — раскладки нет", [1, 2, 3, 4, 5].every((n) => restaurantGalleryLayout(n)?.tiles.length === n) && restaurantGalleryLayout(5)?.grid === GALLERY_GRID_CLASS && restaurantGalleryLayout(4)?.grid === GALLERY_GRID_CLASS && restaurantGalleryLayout(0) === null && restaurantGalleryLayout(6) === null);

  // Единый источник
  const summary = buildRestaurantSummary(restaurantConfig, "Ежедневно 07:30–23:00");
  check("ЕДИНЫЙ ИСТОЧНИК: Hero и сводка карточки показывают один и тот же текст поля «Часы работы ресторана»; время нигде не зашито", full.hero.hours === "Ежедневно 07:30–23:00" && summary.hoursText === full.hero.hours && buildRestaurantSummary(restaurantConfig, "Пн–Пт 9:00–18:00").hoursText === "Пн–Пт 9:00–18:00");
  check("сводка карточки: слова и фото — из конфига ресторана; часы не указаны — часов нет", summary.title === restaurantConfig.card.title && summary.teaser === restaurantConfig.card.teaser && summary.image?.src === restaurantConfig.card.image?.src && buildRestaurantSummary(restaurantConfig, "").hoursText === null && buildRestaurantSummary(restaurantConfig, "  ").hoursText === null);

  // Конфиг студии
  const cfgText = JSON.stringify(restaurantConfig);
  check("в текстах студии нет часовых литералов, цен и «ДЕМО/Пример/тест» (часы — только текст владельца)", !/\d{1,2}[:.]\d{2}/.test(cfgText) && !/\d\s?(₽|руб)/.test(cfgText) && !/Пример|ДЕМО|DEMO|Демонстрац|тестов/i.test(cfgText));
  check("завтрак — дополнительная услуга: в текстах блока нет «включён», «бесплатно», «входит в проживание»", restaurantConfig.breakfast?.terms.kind === "paid_service" && !/включ[её]н|бесплатн|входит в/i.test(JSON.stringify(restaurantConfig.breakfast)));
  check("слова утверждённой карточки и Hero — дословно", restaurantConfig.card.teaser === "Светлый зал отеля для спокойных завтраков и встреч в течение дня." && restaurantConfig.hero.intro === restaurantConfig.card.teaser);
  type Shot = { src: string; alt: string; focal?: string };
  // Кадры, которые стоят на самой странице ресторана (карточка для /about — другая страница, её фото утверждено прежним)
  const pageShots: [string, Shot | undefined][] = [
    ["Hero", restaurantConfig.hero.image],
    ["О ресторане", restaurantConfig.about.image],
    ["Завтрак", restaurantConfig.breakfast?.image],
    ...restaurantConfig.gallery.images.map((image, i): [string, Shot] => [`Галерея ${i + 1}`, image]),
  ];
  const used = pageShots.map(([, image]) => image).filter(Boolean) as Shot[];
  check("все кадры страницы лежат в public/, у каждого есть alt и подобранное кадрирование (focal); порядок галереи сохранён", pageShots.length === 8 && used.length === 8 && used.every((i) => fs.existsSync(path.join("public", i.src)) && i.alt.trim() !== "" && Boolean(i.focal)) && same(restaurantConfig.gallery.images.map((i) => i.src.replace("/images/restaurant/", "")), ["gallery-3.png", "gallery-2.png", "gallery-4.png", "gallery-5.png", "gallery-1.png"]), used.filter((i) => !fs.existsSync(path.join("public", i.src))).map((i) => i.src).join(", "));
  check("роли по именам файлов: hero → Hero, about → «О ресторане», breakfast → завтрак, gallery-1…5 → галерея", restaurantConfig.hero.image?.src === "/images/restaurant/hero.png" && restaurantConfig.about.image?.src === "/images/restaurant/about.png" && restaurantConfig.breakfast?.image?.src === "/images/restaurant/breakfast.png" && same(restaurantConfig.gallery.images.map((i) => i.src).sort(), [1, 2, 3, 4, 5].map((n) => `/images/restaurant/gallery-${n}.png`)));
  check("cta.png на странице не используется (ни в одной секции и не перенесён в другую), но сам файл пользователя не удалён", !used.some((i) => /cta\.png/.test(i.src)) && !/cta\.png/.test(JSON.stringify(restaurantConfig)) && fs.existsSync("public/images/restaurant/cta.png"));
  check("чужие заведения и чужие города не используются (кофейня рядом, завтрак на фоне Рима, фото с чужой вывеской)", used.every((i) => !/coffee-shop|services\/breakfest|services\/hero/.test(i.src)));
  const hashes = used.map((i) => sha(fs.readFileSync(path.join("public", i.src))));
  check("каждый кадр стоит ровно в одной роли: файлы не повторяются ни по имени, ни по содержимому (один кадр под разными именами и разные кропы одного кадра ради количества не используются)", new Set(used.map((i) => i.src)).size === used.length && new Set(hashes).size === hashes.length);
  check("фото Hero, «О ресторане» и завтрака в галерею САМИ не попадают: у галереи свой список из пяти разных кадров, пустой список — секции нет", (() => {
    const noGallery = clone();
    noGallery.gallery.images = [];
    const galleryOnly = new Set(restaurantConfig.gallery.images.map((i) => i.src));
    return buildRestaurantView(input({}, noGallery)).gallery === null && restaurantConfig.gallery.images.length === 5 && [restaurantConfig.hero.image, restaurantConfig.about.image, restaurantConfig.breakfast?.image].every((i) => i && !galleryOnly.has(i.src));
  })());
  // Фактические размеры и вес: страница не должна оставаться на старых миниатюрах, а оптимизатор Next читает исходник не больше предела
  const sizeOf = (file: string) => ({ width: fs.readFileSync(file).readUInt32BE(16), height: fs.readFileSync(file).readUInt32BE(20), bytes: fs.statSync(file).size });
  const sizes = used.map((i) => ({ src: i.src, ...sizeOf(path.join("public", i.src)) }));
  console.log(`  ℹ размеры исходников: ${sizes.map((x) => `${x.src.replace("/images/restaurant/", "")} ${x.width}×${x.height} ${Math.round(x.bytes / 1024)} КБ`).join("; ")}`);
  check("исходники — не миниатюры: каждый не уже 1000 px по ширине, и каждый укладывается в предел оптимизатора Next (8 МБ), поэтому отдаётся через next/image без заранее подготовленных копий", sizes.every((x) => x.width >= 1000 && x.bytes <= 8_000_000), sizes.filter((x) => x.width < 1000 || x.bytes > 8_000_000).map((x) => x.src).join(", "));
  check("фото не растягиваются и не искажаются: везде CoverImage (object-cover с focal), без фиксированной ширины и высоты у изображений", ["RestaurantHero", "RestaurantAbout", "RestaurantBreakfast", "RestaurantGallery"].every((name) => /CoverImage/.test(read(`components/restaurant/${name}.tsx`))) && !/<img\b|<Image\b/.test(fs.readdirSync("components/restaurant").map((f) => read(path.join("components/restaurant", f))).join("\n")));
}

function partServe(): void {
  console.log("\n7. Выдача PDF: порядок защит (доступность — до 304):");
  const content = pdf("serve", 2000);
  const hash = sha(content);
  const calls: string[] = [];
  const deps = (over: Partial<MenuServeDeps> = {}): MenuServeDeps => ({
    restaurantAvailable: () => true,
    slotInUse: () => true,
    head: (slot) => (calls.push(`head:${slot}`), { sha256: hash, bytes: content.length }),
    file: (slot) => (calls.push(`file:${slot}`), { content, sha256: hash, bytes: content.length }),
    label: () => "Основное меню",
    ...over,
  });
  const req = (url: string, headers: Record<string, string> = {}) => new Request(`http://x${url}`, { headers });
  const get = (name: string, d: MenuServeDeps, headers: Record<string, string> = {}, url = `/restaurant/menu/${name}`, body = true) => serveRestaurantMenu(req(url, headers), name, d, body);

  const ok = get("main.pdf", deps());
  check("доступная позиция: 200, application/pdf, inline, ETag = sha256, no-cache, nosniff", ok.status === 200 && ok.headers.get("content-type") === "application/pdf" && /^inline;/.test(ok.headers.get("content-disposition") ?? "") && ok.headers.get("etag") === `"${hash}"` && ok.headers.get("cache-control") === "no-cache" && ok.headers.get("x-content-type-options") === "nosniff");
  const dl = get("main.pdf", deps(), {}, "/restaurant/menu/main.pdf?download=1");
  check("?download=1 — attachment с тем же безопасным именем (из подписи, не из пути); другое значение — просмотр", /^attachment;/.test(dl.headers.get("content-disposition") ?? "") && /filename\*=UTF-8''/.test(dl.headers.get("content-disposition") ?? "") && /^inline;/.test(get("main.pdf", deps(), {}, "/restaurant/menu/main.pdf?download=2").headers.get("content-disposition") ?? ""));
  check("HEAD без тела, те же заголовки", (() => { const r = get("main.pdf", deps(), {}, undefined, false); return r.status === 200 && r.headers.get("content-length") === String(content.length); })());
  check("If-None-Match совпал — 304 без тела; «*» и слабый W/ — тоже; чужой тег — 200", get("main.pdf", deps(), { "if-none-match": `"${hash}"` }).status === 304 && get("main.pdf", deps(), { "if-none-match": "*" }).status === 304 && get("main.pdf", deps(), { "if-none-match": `W/"${hash}"` }).status === 304 && get("main.pdf", deps(), { "if-none-match": '"other"' }).status === 200);

  calls.length = 0;
  const disabledSlot = get("bar.pdf", deps({ slotInUse: (slot) => slot !== "bar" }), { "if-none-match": `"${hash}"` });
  check("позиция отключена студией: 404 даже по прямому адресу и ДАЖЕ с If-None-Match (не 304); база не читалась", disabledSlot.status === 404 && calls.length === 0, JSON.stringify(calls));
  calls.length = 0;
  const disabledSection = get("main.pdf", deps({ restaurantAvailable: () => false }), { "if-none-match": `"${hash}"` });
  check("раздел «Ресторан» выключен студией: 404 для всех позиций, в том числе вместо 304; база не читалась", disabledSection.status === 404 && calls.length === 0 && get("breakfast.pdf", deps({ restaurantAvailable: () => false })).status === 404);
  check("после повторного включения позиции тот же файл снова отдаётся (он не удалялся)", get("bar.pdf", deps()).status === 200);
  check("позиции без файла нет — 404, а не 304 по любому тегу", get("main.pdf", deps({ head: () => null }), { "if-none-match": "*" }).status === 404 && get("main.pdf", deps({ file: () => null })).status === 404);
  check("файл удалили между двумя чтениями — 404 (решает второе чтение)", get("main.pdf", deps({ file: () => null })).status === 404);
  const badNames = ["main", "main.PDF", "main.pdf.exe", "../main.pdf", "dessert.pdf", "main.pdf/x", "Main.pdf", "", "%2e%2e.pdf", `${"a".repeat(24)}.pdf`];
  calls.length = 0;
  check("неверное имя (чужая позиция, регистр, путь, 24-hex адрес документа) — 404 до базы", badNames.every((n) => get(n, deps()).status === 404) && calls.length === 0);
  const resolved = resolveSections(siteConfig.sections.map((s) => (s.key === "restaurant" ? { ...s, enabled: false } : s)), {});
  check("раздел можно выключить штатным механизмом студии: его нет в доступных разделах", !resolved.some((s) => s.key === "restaurant") && resolveSections(siteConfig.sections, {}).some((s) => s.key === "restaurant"));
}

/** Старый PDF-документ: таблица documents заморожена, новый код в неё не пишет, поэтому строка заводится напрямую */
function createLegacyDocument(db: Database.Database, title: string, content: Buffer): { id: string } {
  const id = randomBytes(12).toString("hex");
  db.prepare("INSERT INTO documents (id, title, content, bytes, sha256, sort_order) VALUES (?, ?, ?, ?, ?, 0)").run(id, title, content, content.length, sha(content));
  return { id };
}

function partSeparation(): void {
  console.log("\n8. Меню отделено от юридических документов:");
  const db = openRaw("a-separation.db");
  const doc = (title: string) => {
    const content = pdf(title);
    return createLegacyDocument(db, title, content);
  };
  doc("Правила проживания");
  doc("Политика");
  const docsBefore = JSON.stringify(db.prepare("SELECT id, title, bytes, sha256, is_published, sort_order, purpose, revision FROM documents ORDER BY id").all());
  const x = pdf("m");
  putMenuFile(db, "main", 0, { content: x, sha256: sha(x) });
  putMenuFile(db, "bar", 0, { content: x, sha256: sha(x) });
  deleteMenuFile(db, "bar", 1);
  replaceHours(db, { restaurant: "Ежедневно 09:00–18:00" }, "0");
  const docsAfter = JSON.stringify(db.prepare("SELECT id, title, bytes, sha256, is_published, sort_order, purpose, revision FROM documents ORDER BY id").all());
  check("операции с меню и расписаниями не меняют `documents` ни в одном поле (число, порядок, назначение, версии)", docsBefore === docsAfter && (db.prepare("SELECT COUNT(*) FROM documents").pluck().get() as number) === 2);
  check("меню не занимает лимит юридических документов: они по-прежнему считаются только из `documents`", (db.prepare("SELECT COUNT(*) FROM documents").pluck().get() as number) === 2 && (db.prepare("SELECT COUNT(*) FROM restaurant_menu_slots").pluck().get() as number) === 2);
  const purposeRejected = (() => {
    try {
      db.prepare("INSERT INTO documents (id, title, content, bytes, sha256, sort_order, purpose) VALUES (?, 'x', ?, 1, ?, 9, 'restaurant_menu')").run("d".repeat(24), Buffer.from("x"), "a".repeat(64));
      return false;
    } catch {
      return true;
    }
  })();
  check("назначение «Правила проживания» остаётся единственным значением purpose; меню им не становится", purposeRejected && /purpose\s+TEXT CHECK \(purpose IS NULL OR purpose IN \('stay_rules'\)\)/.test(SCHEMA));
  check("«Правила проживания» назначаются и переносятся независимо от меню: назначение уникально среди документов, меню в нём не участвует", (db.prepare("SELECT COUNT(*) FROM documents WHERE purpose IS NOT NULL").pluck().get() as number) === 0 && (() => {
    try {
      db.prepare("UPDATE documents SET purpose = 'stay_rules' WHERE rowid = 1").run();
      return true;
    } catch {
      return false;
    }
  })());
  const src = ["lib/db/restaurantMenu.ts", "lib/db/restaurantHours.ts", "lib/db/restaurantHoursHandoff.ts", "lib/restaurantHours.ts", "lib/restaurantMenu.ts", "lib/restaurantMenuResponse.ts", "lib/restaurant.ts"].map((f) => stripComments(read(f))).join("\n");
  check("модули ресторана не читают и не пишут `documents`, не вызывают модули документов (кроме общих чистых функций файла)", !/FROM documents|INTO documents|UPDATE documents|lib\/db\/documents|from "@\/lib\/documents"/.test(src));
  const others = ["lib/db/documents.ts", "lib/db/siteDocuments.ts", "lib/siteDocuments.ts", "lib/guestsPage.ts", "components/admin/legal/DocumentsManager.tsx", "app/(site)/guests/page.tsx", "app/admin/(protected)/legal/page.tsx"].map((f) => stripComments(read(f))).join("\n");
  check("ни один модуль «Гостям» и реквизитов не знает про меню ресторана", !/restaurant_menu|restaurantMenu|restaurant\/menu|lib\/restaurant/.test(others));
  db.close();
}

// ── Сохранность прежних данных ────────────────────────────────────────────────────────────────

function tableHashes(dbPath: string): Record<string, string> {
  return readDb(dbPath, (db) => {
    const names = (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").pluck().all() as string[]);
    const out: Record<string, string> = {};
    for (const name of names) {
      let rows: unknown[];
      try {
        rows = db.prepare(`SELECT * FROM "${name}" ORDER BY rowid`).raw().all();
      } catch {
        rows = db.prepare(`SELECT * FROM "${name}"`).raw().all();
      }
      out[name] = createHash("sha1").update(JSON.stringify(rows, (_k, v) => (Buffer.isBuffer(v) ? v.toString("base64") : v))).digest("hex");
    }
    out["sqlite_sequence"] = createHash("sha1").update(JSON.stringify(db.prepare("SELECT * FROM sqlite_sequence ORDER BY name").raw().all())).digest("hex");
    return out;
  });
}

const RESTAURANT_TABLES = ["restaurant_hours", "restaurant_menu_slots", "restaurant_schedule_days", "restaurant_schedule_state"];

async function partOldDatabase(): Promise<void> {
  console.log("\n9. Обновление прежней базы: прежние данные не меняются, добавляются только четыре таблицы ресторана:");
  const source = initSite("old-source");
  const userTables = (dbPath: string) => readDb(dbPath, (db) => db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").pluck().all() as string[]);
  const oldDb = path.join(WORK, "old-shape", "hotel.db");
  fs.mkdirSync(path.dirname(oldDb), { recursive: true });
  if (process.env.RESTAURANT_OLD_DB) {
    fs.copyFileSync(process.env.RESTAURANT_OLD_DB, oldDb);
    console.log(`  (RESTAURANT_OLD_DB: проверяется настоящая прежняя база ${process.env.RESTAURANT_OLD_DB})`);
  } else {
    // База «как у прежнего кода»: данные инициализации, но без таблиц ресторана
    fs.copyFileSync(source, oldDb);
    const db = new Database(oldDb);
    for (const table of RESTAURANT_TABLES) db.exec(`DROP TABLE IF EXISTS ${table}`);
    db.pragma("wal_checkpoint(TRUNCATE)");
    db.close();
  }
  check("исходная база — без таблиц ресторана (как у прежнего кода)", RESTAURANT_TABLES.every((t) => !userTables(oldDb).includes(t)));
  const before = tableHashes(oldDb);
  const beforeNames = userTables(oldDb);
  const opened = await worker("open", oldDb);
  check("новый код открывает прежнюю базу полной инициализацией сайта без ошибок", opened.ok === true && opened.exit === 0, JSON.stringify(opened));
  const after = tableHashes(oldDb);
  const afterNames = userTables(oldDb);
  const changed = Object.keys(before).filter((t) => before[t] !== after[t]);
  check("ни одна прежняя таблица не изменилась: документы, реквизиты, контакты, подразделения, соцсети, услуги, категории, заявки, метки переходов", changed.length === 0 && beforeNames.every((t) => afterNames.includes(t)), changed.join(", "));
  const added = afterNames.filter((t) => !beforeNames.includes(t));
  check("добавлены ровно четыре таблицы ресторана и они пусты (в прежней базе нет данных ресторана — переносить нечего, сид не заполняет)", same(added, RESTAURANT_TABLES) && RESTAURANT_TABLES.every((t) => readDb(oldDb, (db) => db.prepare(`SELECT COUNT(*) FROM ${t}`).pluck().get()) === 0), added.join(", "));
  const legacy = readDb(oldDb, (db) => db.prepare("SELECT key FROM legacy_handoff ORDER BY key").pluck().all() as string[]);
  check("метки в `legacy_handoff` не добавляются (признак «перенесено» — сама строка часов): набор ключей прежний", !legacy.some((k) => /restaurant/.test(k)));
  const snapshot = tableHashes(oldDb);
  await Promise.all([worker("open", oldDb), worker("open", oldDb), worker("open", oldDb)]);
  const reopened = tableHashes(oldDb);
  check("повторные и одновременные открытия ничего не пишут (ни в прежние, ни в новые таблицы)", same(snapshot, reopened));
  check("откат безопасен: прежние модули новых таблиц не читают — их знают только модули ресторана, схема, проверки и документы", (() => {
    const hits: string[] = [];
    const walk = (dir: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          if (["node_modules", ".next", "tmp", ".git", "public"].includes(entry.name)) continue;
          walk(full);
        } else if (/\.(ts|tsx|sql)$/.test(entry.name) && /restaurant_menu_slots|restaurant_schedule_days|restaurant_schedule_state|restaurant_hours/.test(read(full))) hits.push(full);
      }
    };
    for (const dir of ["lib", "app", "components", "scripts", "config", "types"]) walk(dir);
    const allowed = /(lib[\\/]db\.ts|lib[\\/]db[\\/](schema\.sql|restaurant(Menu|Hours|HoursHandoff)\.ts)|lib[\\/]restaurant[A-Za-z]*\.ts|scripts[\\/](restaurant|schema-check|presentation))/;
    return hits.every((f) => allowed.test(f));
  })());
}

async function partMigration(): Promise<void> {
  console.log("\n9б. Перенос прежних структурных расписаний в текстовые часы (один раз, без потери смысла):");
  const base = initSite("mig-base");
  const hoursRows = (dbPath: string) => readDb(dbPath, (db) => db.prepare("SELECT restaurant, breakfast, revision FROM restaurant_hours").all() as { restaurant: string; breakfast: string; revision: number }[]);
  const legacyHash = (dbPath: string) => readDb(dbPath, (db) => createHash("sha1").update(JSON.stringify([db.prepare("SELECT * FROM restaurant_schedule_days ORDER BY schedule, day").raw().all(), db.prepare("SELECT * FROM restaurant_schedule_state").raw().all()])).digest("hex"));
  const nb = (value: string) => value.replace(/ /g, " ");

  /** База «до перехода»: как у прежнего кода — структурные расписания есть, текстовых часов нет */
  function legacyDb(name: string, weeks: { restaurant?: WeekSchedule; breakfast?: WeekSchedule }, revision = 3): string {
    const dbPath = path.join(WORK, name, "hotel.db");
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    fs.copyFileSync(base, dbPath);
    const db = new Database(dbPath);
    db.exec("DROP TABLE IF EXISTS restaurant_hours");
    const insert = db.prepare("INSERT INTO restaurant_schedule_days (schedule, day, state, opens, closes) VALUES (?, ?, ?, ?, ?)");
    for (const [key, week] of Object.entries(weeks) as ["restaurant" | "breakfast", WeekSchedule][]) {
      week.forEach((day, index) => {
        if (day) insert.run(key, index + 1, day.state, day.state === "hours" ? day.opens : null, day.state === "hours" ? day.closes : null);
      });
    }
    db.prepare("INSERT INTO restaurant_schedule_state (id, revision) VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET revision = ?").run(revision, revision);
    db.pragma("wal_checkpoint(TRUNCATE)");
    db.close();
    return dbPath;
  }

  check("пустая база (в прежних таблицах ничего нет): после открытия строки часов нет — расписания автоматически не появляются", hoursRows(base).length === 0);
  const emptyLegacy = legacyDb("mig-empty", {}, 2);
  await worker("open", emptyLegacy);
  check("перенос ПУСТОГО расписания (версия прежнего расписания была, строк дней нет): строки часов не создаётся, поля пусты", hoursRows(emptyLegacy).length === 0);

  const cases: [string, { restaurant?: WeekSchedule; breakfast?: WeekSchedule }, string, string][] = [
    ["ежедневное: ресторан и завтрак", { restaurant: uniform(hours("07:30", "23:00")), breakfast: uniform(hours("07:30", "11:00")) }, "Ежедневно 07:30–23:00", "Ежедневно 07:30–11:00"],
    ["недельное (дни, закрытие после полуночи, выходной)", { restaurant: weekOf({ 0: hours("12:00", "23:00"), 1: hours("12:00", "23:00"), 2: hours("12:00", "23:00"), 3: hours("12:00", "23:00"), 4: hours("12:00", "01:00"), 5: hours("12:00", "01:00"), 6: CLOSED }) }, "Пн–Чт 12:00–23:00; Пт, Сб 12:00–01:00 (до 01:00 следующего дня); Вс — выходной", ""],
    ["ночное на каждый день (закрытие на следующие сутки названо)", { restaurant: uniform(hours("18:00", "02:00")) }, "Ежедневно 18:00–02:00 (до 02:00 следующего дня)", ""],
    ["круглосуточное и выходной по дням у завтрака", { restaurant: uniform(ALL_DAY), breakfast: weekOf({ 0: hours("07:30", "11:00"), 1: hours("07:30", "11:00"), 2: hours("07:30", "11:00"), 3: hours("07:30", "11:00"), 4: hours("07:30", "11:00"), 5: ALL_DAY, 6: CLOSED }) }, "Круглосуточно", "Пн–Пт 07:30–11:00; Сб круглосуточно; Вс — выходной"],
    ["только завтрак", { breakfast: uniform(hours("08:00", "10:30")) }, "", "Ежедневно 08:00–10:30"],
    ["дни без значения (только Пн–Пт) — «ежедневно» не появляется", { restaurant: weekOf({ 0: hours("09:00", "18:00"), 1: hours("09:00", "18:00"), 2: hours("09:00", "18:00"), 3: hours("09:00", "18:00"), 4: hours("09:00", "18:00") }) }, "Пн–Пт 09:00–18:00", ""],
  ];
  for (const [name, weeks, wantRestaurant, wantBreakfast] of cases) {
    const dbPath = legacyDb(`mig-${cases.findIndex((c) => c[0] === name)}`, weeks);
    const legacyBefore = legacyHash(dbPath);
    await worker("open", dbPath);
    const rows = hoursRows(dbPath);
    check(`перенос: ${name} → «${wantRestaurant}» / «${wantBreakfast}»; версия 1; прежние таблицы не тронуты`, rows.length === 1 && nb(rows[0]!.restaurant) === wantRestaurant && nb(rows[0]!.breakfast) === wantBreakfast && rows[0]!.revision === 1 && legacyHash(dbPath) === legacyBefore, JSON.stringify(rows));
  }

  const heavy = weekOf({ 0: hours("12:00", "23:00"), 1: hours("12:00", "23:00"), 2: hours("10:00", "22:00"), 3: hours("12:00", "01:00"), 4: hours("12:00", "01:00"), 5: hours("14:00", "02:00"), 6: CLOSED });
  const heavyDb = legacyDb("mig-heavy", { restaurant: heavy });
  await worker("open", heavyDb);
  const heavyRow = hoursRows(heavyDb)[0]!;
  check(`перенос: точное представление длиннее ${HOURS_MAX} символов сохраняется ПОЛНОСТЬЮ, не обрезано (${hoursLength(heavyRow.restaurant)} символов)`, hoursLength(heavyRow.restaurant) > HOURS_MAX && nb(heavyRow.restaurant) === nb(legacyHoursText(heavy)) && /Вс — выходной$/.test(heavyRow.restaurant));
  const heavyRead = readDb(heavyDb, (db) => readHours(db));
  check("длинное перенесённое значение читается целиком; админка называет его перенесённым (`isOverLimit`); неизменённое сохраняется, изменённое подчиняется лимиту", heavyRead.restaurant === heavyRow.restaurant && isOverLimit(heavyRead.restaurant) && (() => {
    const db = new Database(heavyDb);
    try {
      const keep = replaceHours(db, { restaurant: heavyRead.restaurant, breakfast: "Ежедневно 07:30–11:00" }, heavyRead.version);
      const edit = replaceHours(db, { restaurant: `${heavyRead.restaurant} !` }, keep.ok ? keep.version : "x");
      return keep.ok && keep.restaurant === heavyRead.restaurant && !edit.ok && edit.error === "invalid_fields";
    } finally {
      db.close();
    }
  })());

  // Повторный запуск, правки владельца, очистка
  const dailyDb = legacyDb("mig-repeat", { restaurant: uniform(hours("07:30", "23:00")), breakfast: uniform(hours("07:30", "11:00")) });
  await worker("open", dailyDb);
  const first = JSON.stringify(hoursRows(dailyDb));
  await Promise.all([worker("open", dailyDb), worker("open", dailyDb), worker("open", dailyDb), worker("open", dailyDb)]);
  check("повторный и одновременный запуск (четыре процесса): строка одна, значения и версия те же", JSON.stringify(hoursRows(dailyDb)) === first && hoursRows(dailyDb).length === 1);
  const editor = new Database(dailyDb);
  const edited = replaceHours(editor, { restaurant: "Пн–Пт 09:00–18:00", breakfast: "По записи" }, "1");
  editor.close();
  await worker("open", dailyDb);
  check("правки владельца не перезаписываются повторным запуском, хотя прежние структурные данные всё ещё лежат в базе", edited.ok && hoursRows(dailyDb)[0]!.restaurant === "Пн–Пт 09:00–18:00" && hoursRows(dailyDb)[0]!.breakfast === "По записи" && hoursRows(dailyDb)[0]!.revision === 2);
  const cleaner = new Database(dailyDb);
  const clearedAll = replaceHours(cleaner, { restaurant: "", breakfast: "" }, "2");
  cleaner.close();
  await worker("open", dailyDb);
  const afterClear = hoursRows(dailyDb);
  check("очищенные владельцем поля не восстанавливаются: после очистки и повторного запуска строка остаётся пустой (версия 3), а не возвращает перенесённый текст", clearedAll.ok && afterClear.length === 1 && afterClear[0]!.restaurant === "" && afterClear[0]!.breakfast === "" && afterClear[0]!.revision === 3);
  const tamper = new Database(dailyDb);
  tamper.prepare("UPDATE restaurant_schedule_days SET opens = '01:00' WHERE schedule = 'restaurant' AND day = 1").run();
  tamper.close();
  await worker("open", dailyDb);
  check("прежние таблицы больше не источник: правка прежних данных после переноса на сайт и в админку не влияет", JSON.stringify(hoursRows(dailyDb)) === JSON.stringify(afterClear) && readDb(dailyDb, (db) => readHours(db).restaurant) === "");
  const sourceOfTruth = [read("lib/db/restaurantHours.ts"), read("lib/restaurant.ts"), read("lib/db/restaurantMenu.ts")].map(stripComments).join("\n");
  check("модули чтения и записи часов не знают прежних таблиц (их читает только одноразовый перенос); перенос не удаляет прежние таблицы", !/restaurant_schedule/.test(sourceOfTruth) && !/DROP TABLE|DELETE FROM restaurant_schedule/i.test(stripComments(read("lib/db/restaurantHoursHandoff.ts"))) && /restaurant_schedule_days/.test(read("lib/db/schema.sql")));
}

async function partBackup(): Promise<void> {
  console.log("\n10. Резервная копия и восстановление (media:backup, media:verify, media:restore):");
  const dbPath = initSite("b-site");
  fs.mkdirSync(path.join(path.dirname(dbPath), "media"), { recursive: true });
  const seed = new Database(dbPath, { timeout: 20_000 });
  const files: Record<string, Buffer> = { main: pdf("backup-main", 400_000), breakfast: pdf("backup-breakfast", 3_000), bar: pdf("backup-bar", 1_200_000) };
  for (const [slot, content] of Object.entries(files)) putMenuFile(seed, slot as RestaurantMenuSlot, 0, { content, sha256: sha(content) });
  putMenuFile(seed, "bar", 1, { content: files.bar!, sha256: sha(files.bar!) });
  deleteMenuFile(seed, "breakfast", 1);
  replaceHours(seed, { restaurant: "Пн–Чт 12:00–23:00, Пт–Сб 12:00–01:00, Вс — выходной", breakfast: "Ежедневно 07:30–11:00" }, "0");
  // Перенесённое длинное значение (длиннее 80 символов) тоже должно пережить копию и восстановление
  seed.prepare("UPDATE restaurant_hours SET breakfast = ?, revision = revision + 1 WHERE id = 1").run(`Пн–Пт 07:30–11:00; ${"Сб — завтрак по записи; ".repeat(5)}Вс — выходной`);
  const live = {
    slots: seed.prepare("SELECT slot, revision, content, bytes, sha256, updated_at FROM restaurant_menu_slots ORDER BY slot").all(),
    hours: seed.prepare("SELECT * FROM restaurant_hours").all(),
  };
  seed.close();

  const tsx = path.join(BIN, "tsx");
  const run = (script: string, args: string[]) => spawnSync(tsx, [script, ...args], { env: env(dbPath), encoding: "utf-8" });
  const outDir = path.join(WORK, "b-backups");
  const backup = run("scripts/media-backup.ts", [`--out=${outDir}`]);
  check("npm run media:backup на базе с меню и часами — копия создана", backup.status === 0, `${backup.stdout}${backup.stderr}`.slice(-600));
  const dir = fs.readdirSync(outDir).map((n) => path.join(outDir, n))[0]!;
  check("копия — одна папка с manifest.json и hotel.db", Boolean(dir) && fs.existsSync(path.join(dir, "manifest.json")) && fs.existsSync(path.join(dir, "hotel.db")));
  const verifyLive = run("scripts/media-verify.ts", []);
  check("npm run media:verify живой базы: «Согласовано», меню не мешает", verifyLive.status === 0, `${verifyLive.stdout}${verifyLive.stderr}`.slice(-400));
  const verifyOnly = run("scripts/media-restore.ts", [`--from=${dir}`, "--verify-only"]);
  check("npm run media:restore --verify-only — копия цела", verifyOnly.status === 0, `${verifyOnly.stdout}${verifyOnly.stderr}`.slice(-400));
  const restoredDb = path.join(WORK, "b-restored", "hotel.db");
  const restore = run("scripts/media-restore.ts", [`--from=${dir}`, `--db=${restoredDb}`, `--media=${path.join(WORK, "b-restored", "media")}`]);
  check("npm run media:restore в новое место — восстановлено", restore.status === 0, `${restore.stdout}${restore.stderr}`.slice(-600));
  const restored = readDb(restoredDb, (db) => ({
    slots: db.prepare("SELECT slot, revision, content, bytes, sha256, updated_at FROM restaurant_menu_slots ORDER BY slot").all() as { content: Buffer | null }[],
    hours: db.prepare("SELECT * FROM restaurant_hours").all(),
    integrity: db.prepare("PRAGMA integrity_check").pluck().get(),
  }));
  const liveSlots = live.slots as { content: Buffer | null }[];
  check("PDF меню после восстановления совпадают побайтово (содержимое, размер, хэш, версия); удалённая позиция осталась пустой с версией", restored.slots.length === liveSlots.length && restored.slots.every((s, i) => (s.content === null ? liveSlots[i]!.content === null : s.content.equals(liveSlots[i]!.content!)) && JSON.stringify({ ...s, content: undefined }) === JSON.stringify({ ...liveSlots[i], content: undefined })));
  check("часы (оба поля, включая перенесённое длинное значение) и их версия после восстановления совпадают; база цела", same(restored.hours, live.hours) && restored.hours.length === 1 && restored.integrity === "ok");
}

// ── Исходники ─────────────────────────────────────────────────────────────────────────────────

function partSources(): void {
  console.log("\n11. Исходники: рубежи, которые держит код:");
  const hoursRoute = stripComments(read("app/api/admin/restaurant/hours/route.ts"));
  const menuRoute = stripComments(read("app/api/admin/restaurant/menu/[slot]/route.ts"));
  check("ручки записи ресторана первым делом зовут guardWrite (вход и Origin); чтение тела — после", /guardWrite\(request\)/.test(hoursRoute) && (menuRoute.match(/guardWrite\(request\)/g) ?? []).length === 2 && menuRoute.indexOf("guardWrite") < menuRoute.indexOf("receiveDocument"));
  check("загрузка меню — те же приём тела и слоты, что у документов (receiveDocument), версия проверяется ДО чтения тела и окончательно под блокировкой", /receiveDocument/.test(menuRoute) && menuRoute.indexOf("before.revision !== revision") < menuRoute.indexOf("receiveDocument("));
  check("тело часов (два текстовых поля) — строгая схема (лишний ключ — 400)", /strictObject/.test(stripComments(read("lib/restaurantApi.ts"))) && /safeParse/.test(hoursRoute));
  check("модули записи не импортируют `@/lib/db` (соединение — параметр)", !/from "@\/lib\/db"/.test(read("lib/db/restaurantMenu.ts") + read("lib/db/restaurantHours.ts") + read("lib/db/restaurantHoursHandoff.ts")));
  check("ресторан не пишет в `revalidatePath`: страницы собираются на каждый запрос (force-dynamic)", !/revalidatePath/.test(read("lib/restaurant.ts")) && /dynamic = "force-dynamic"/.test(read("app/(site)/restaurant/page.tsx")) && /dynamic = "force-dynamic"/.test(read("app/(site)/restaurant/menu/[file]/route.ts")));
  const page = stripComments(read("app/(site)/restaurant/page.tsx"));
  check("страница: раздел выключен — notFound(); порядок блоков Hero → О ресторане → завтрак → меню → галерея → блок связи → компактный выбор дат", /isRestaurantAvailable\(\)\) notFound\(\)/.test(page) && ["<RestaurantHero", "<RestaurantAbout", "<RestaurantBreakfast", "<RestaurantMenu", "<RestaurantGallery", "<ContactBlock", "<CompactBooking"].map((t) => page.indexOf(t)).every((pos, i, arr) => pos >= 0 && (i === 0 || pos > arr[i - 1]!)));
  check("флаг SECTION_HAS_PAGE.restaurant включён вместе с файлом страницы", SECTION_HAS_PAGE.restaurant === true && fs.existsSync("app/(site)/restaurant/page.tsx"));
  const anchor = stripComments(read("components/restaurant/MenuAnchorButton.tsx"));
  check("«Посмотреть меню»: при reduced-motion прокрутка `instant` (не `auto`), фокус на заголовок секции, свой scroll-margin на высоту шапки не задан", /prefers-reduced-motion: reduce/.test(anchor) && /"instant"/.test(anchor) && !/behavior: reduced \? "auto"/.test(anchor) && /querySelector<HTMLElement>\("h2"\)\?\.focus\(\{ preventScroll: true \}\)/.test(anchor) && !/scroll-mt-\[?var\(--header|scroll-margin-top/.test(anchor + stripComments(read("components/restaurant/RestaurantMenu.tsx"))) && /tabIndex=\{-1\}/.test(read("components/restaurant/RestaurantMenu.tsx")));
  const menuCard = stripComments(read("components/restaurant/RestaurantMenu.tsx"));
  check("карточка меню: две отдельные ссылки (просмотр в новой вкладке и скачивание), без вложенных ссылок", (menuCard.match(/<a\b/g) ?? []).length === 2 && /<\/a>\s*<a\b/.test(menuCard) && /target="_blank"/.test(menuCard) && /download\b/.test(menuCard));
  const lightbox = stripComments(read("components/rooms/RoomLightbox.tsx"));
  check("просмотр фото при одном кадре: без стрелок, счётчика, ленты миниатюр и свайпа; контракт пропсов прежний", /const single = photos\.length <= 1/.test(lightbox) && (lightbox.match(/!single &&/g) ?? []).length >= 3 && /single \?/.test(lightbox) && /touchStartX\.current === null \|\| single/.test(lightbox) && /photos, label, initialIndex, onClose/.test(read("components/rooms/RoomLightbox.tsx").replace(/\s+/g, " ")));
  const gallery = stripComments(read("components/restaurant/RestaurantGallery.tsx"));
  check("галерея ресторана: плитка открывает весь набор с выбранного кадра, «Смотреть все фото» — с первого и только если есть что показать; фокус возвращается", /photos=\{view\.all\}/.test(gallery) && /open\(0, event\.currentTarget\)/.test(gallery) && /open\(index, event\.currentTarget\)/.test(gallery) && /view\.hasMore &&/.test(gallery) && /triggerRef\.current\?\.focus\(\)/.test(gallery));
  const hero = stripComments(read("components/restaurant/RestaurantHero.tsx"));
  check("Hero: фото через общий CoverImage, грузится сразу (eager); без фото страница строится (блок без фото — в проверке «другой отель»)", /CoverImage/.test(hero) && /\beager\b/.test(hero) && !/<img\b/.test(hero));
  const heroSource = hero;
  check("Hero: один статичный факт часов — без раскрытия и интерактивности: компонента RestaurantFacts нет, в Hero нет кнопок раскрытия, aria-expanded и состояния", !fs.existsSync("components/restaurant/RestaurantFacts.tsx") && !/aria-expanded|useState|"use client"|RestaurantFacts/.test(heroSource) && /hero\.hours/.test(heroSource) && !/hero\.facts/.test(heroSource));
  const contactBlock = stripComments(read("components/layout/ContactBlock.tsx"));
  check("блок связи — общий компонент без фото; старого RestaurantCta нет; заголовок → описание → «Позвонить» → мессенджеры; кнопка столика не выводится", !fs.existsSync("components/restaurant/RestaurantCta.tsx") && !/CoverImage|<img\b|<Image\b/.test(contactBlock) && contactBlock.indexOf("{heading}") > 0 && contactBlock.indexOf("{heading}") < contactBlock.indexOf("{description}") && contactBlock.indexOf("{description}") < contactBlock.indexOf("messengers.map") && !/RestaurantCtaButton|Забронировать/.test(contactBlock + page));
  const allSource = ["app/(site)/restaurant/page.tsx", "config/restaurant.config.ts", "lib/restaurantPage.ts", "lib/restaurantSchedule.ts", "lib/restaurant.ts", ...fs.readdirSync("components/restaurant").map((f) => `components/restaurant/${f}`)].map((f) => stripComments(read(f))).join("\n");
  check("секции «Перед визитом» нет нигде: ни компонента, ни заголовка, ни настройки, ни якоря", !/Перед визитом|BeforeVisit|beforeVisit|before-visit/.test(allSource) && !fs.existsSync("components/restaurant/RestaurantBeforeVisit.tsx"));
  const compSrc = fs.readdirSync("components/restaurant").map((f) => stripComments(read(path.join("components/restaurant", f)))).join("\n");
  check("в компонентах ресторана нет часовых литералов и своих копий расписания", !/\d{1,2}:\d{2}/.test(compSrc));
  const nav = stripComments(read("components/admin/AdminNav.tsx"));
  check("админка: один пункт «Ресторан» верхнего уровня, скрыт при выключенном разделе", /label: "Ресторан", href: "\/admin\/restaurant"/.test(nav) && /restaurantEnabled/.test(nav));
  const adminSrc = stripComments(read("components/admin/restaurant/HoursEditor.tsx") + read("components/admin/restaurant/MenuManager.tsx") + read("app/admin/(protected)/restaurant/page.tsx"));
  check("владелец НЕ правит: тексты, фото, условия завтрака, подразделение и канал связи (в админке нет таких полей и ручек)", !/departmentId|contact\.action|breakfast\.terms|hotel-department|restaurantConfig\.(hero|about|gallery|card)/.test(adminSrc));
  const editor = stripComments(read("components/admin/restaurant/HoursEditor.tsx"));
  check("админка часов — два обычных однострочных текстовых поля: нет переключателей режимов, редактора дней, выбора состояний и интервалов; лимит и подсказки из общего модуля", (editor.match(/type="text"/g) ?? []).length === 1 && /keys\.map/.test(editor) && !/<select|type="radio"|type="checkbox"|<fieldset|switchMode|DAY_FULL|normalizeTime|checkWeek|scheduleSentence/.test(editor) && /HOURS_PLACEHOLDERS\[key\]/.test(editor) && /checkHoursField/.test(editor) && !fs.existsSync("components/admin/restaurant/ScheduleEditor.tsx") && !fs.existsSync("lib/restaurantScheduleDraft.ts"));
  check("«устарело»: нет безусловной перезаписи — замена идёт с версией из ответа, объяснение на экране, черновик остаётся; есть «Показать сохранённые часы»", /save\(stale\.version\)/.test(editor) && /Запись проверит, что с этого момента часы никто не менял/.test(editor) && /Показать сохранённые часы/.test(editor) && /замена не выполнена/.test(editor) && !/force|overwrite|ignoreVersion/i.test(editor));
  const contacts = ["lib/db/hotelDepartmentContacts.ts", "lib/hotelDepartmentContacts.ts", "lib/departmentChannels.ts", "lib/departmentContactFields.ts"].map((f) => stripComments(read(f))).join("\n");
  check("модули контактов не зависят от ресторана", !/restaurant_|FROM restaurant|from "@\/lib\/restaurant|from "@\/components\/restaurant|config\/restaurant/.test(contacts));
  const refs = stripComments(read("lib/db/departmentContactReferences.ts"));
  check("реестр защиты удаления не импортирует `@/lib/db`; ресторан подключён записью `ids`", !/from "@\/lib\/db"/.test(refs) && /kind: "ids"[^}]*restaurantDepartmentIds/.test(refs));
  check("карточка ресторана на /about читает ресторан: страница передаёт getRestaurantSummary(), в конфиге /about — только ссылка на источник", /getRestaurantSummary\(\)/.test(read("app/(site)/about/page.tsx")) && same(siteConfig.aboutPage.extras.items[0], { source: "restaurant" }));
}

function partPresentation(): void {
  console.log("\n12. Презентационный набор (presentation:restaurant): настоящие PDF и безопасное применение:");
  const manifest = JSON.parse(read(path.join(RESTAURANT_PDF_DIR, "manifest.json"))) as { documents: { file: string; slot: string; htmlSha256: string; pdfSha256: string; bytes: number; pages: number | null; text: string }[] };
  check("три PDF по трём позициям меню, имена файлов — латиницей", PRESENTATION_MENUS.length === 3 && same(PRESENTATION_MENUS.map((m) => m.slot).sort(), [...RESTAURANT_MENU_SLOTS].sort()) && PRESENTATION_MENUS.every((m) => /^[a-z-]+\.pdf$/.test(m.file) && restaurantConfig.menu.items.some((i) => i.slot === m.slot && i.label === m.title)));
  const entries = PRESENTATION_MENUS.map((doc) => ({ doc, entry: manifest.documents.find((d) => d.file === doc.file), data: fs.existsSync(path.join(RESTAURANT_PDF_DIR, doc.file)) ? fs.readFileSync(path.join(RESTAURANT_PDF_DIR, doc.file)) : null }));
  check("файлы совпадают с манифестом (хэш PDF) и с данными (хэш HTML): правка данных без пересборки PDF видна", entries.every(({ doc, entry, data }) => entry && data && sha(data) === entry.pdfSha256 && sha(Buffer.from(buildMenuHtml(doc))) === entry.htmlSha256 && entry.bytes === data.length), entries.filter(({ doc, entry, data }) => !(entry && data && sha(data) === entry.pdfSha256 && sha(Buffer.from(buildMenuHtml(doc))) === entry.htmlSha256)).map(({ doc }) => doc.file).join(", "));
  check("каждый файл проходит проверку PDF по содержимому, укладывается в лимит 10 МБ и занимает одну страницу", entries.every(({ data, entry }) => data && checkPdfBytes(data).ok && data.length <= MAX_DOCUMENT_BYTES && entry?.pages === 1));
  check("это настоящие читаемые документы с кириллицей: pdftotext извлекает русский текст, заголовок и блюда с ценами в рублях", entries.every(({ doc, entry }) => entry && /[А-Яа-яЁё]{4,}/.test(entry.text) && entry.text.includes(doc.title) && entry.text.includes("РЕСТОРАН ОТЕЛЯ") && /\d+ ₽/.test(entry.text) && doc.sections.every((s) => entry.text.includes(s.heading))));
  const allText = manifest.documents.map((d) => d.text).join("\n");
  check("в файлах нет часов работы, расписаний и условий завтрака (платный он или включён): они живут только в расписаниях, конфиге и услугах", !/\d{1,2}[:.]\d{2}/.test(allText) && !/включ[её]н|бесплатн|входит в|ежедневно|круглосуточ|выходн|шведск|работаем|режим работы|стоимость завтрака/i.test(allText) && !/\d{1,2}[:.]\d{2}/.test(JSON.stringify(PRESENTATION_MENUS)));
  check("публичных пометок «ДЕМО/Пример/тест» в файлах нет; чужих заведений и брендов нет", !/ДЕМО|DEMO|Пример|тестов|образец/i.test(allText));

  const db = openRaw("a-presentation.db");
  const docs = db.prepare("SELECT COUNT(*) FROM documents").pluck();
  const full = applyRestaurantPresentation(db, { variant: "full" });
  check("полный набор на нетронутой базе: часы (два текстовых поля) и три PDF применены; версия часов 1, версии позиций 1", full.hours === "применено" && Object.values(full.menu).every((v) => v === "применено") && readHours(db).version === "1" && readMenuSlots(db).every((m) => m.revision === 1 && m.bytes !== null) && readHours(db).restaurant === PRESENTATION_HOURS.full.restaurant && readHours(db).breakfast === PRESENTATION_HOURS.full.breakfast && PRESENTATION_HOURS.full.restaurant === "Ежедневно 07:30–23:00" && PRESENTATION_HOURS.full.breakfast === "Ежедневно 07:30–11:00");
  const bytesBefore = readMenuSlots(db).map((m) => m.bytes);
  const again = applyRestaurantPresentation(db, { variant: "full" });
  check("повторное применение ничего не меняет: часы и позиции пропущены, версии те же", again.hours.startsWith("пропущено") && Object.values(again.menu).every((v) => v.startsWith("пропущено")) && readHours(db).version === "1" && readMenuSlots(db).every((m) => m.revision === 1) && same(readMenuSlots(db).map((m) => m.bytes), bytesBefore));
  check("файл в базе — ровно тот, что в репозитории (побайтово)", PRESENTATION_MENUS.every((m) => readMenuFile(db, m.slot)!.content.equals(fs.readFileSync(path.join(RESTAURANT_PDF_DIR, m.file)))));
  check("сценарий не трогает документы страницы «Гостям»", (docs.get() as number) === 0);
  db.close();

  const owner = openRaw("a-presentation-owner.db");
  const mine = pdf("owner-file", 400);
  putMenuFile(owner, "main", 0, { content: mine, sha256: sha(mine) });
  putMenuFile(owner, "bar", 0, { content: mine, sha256: sha(mine) });
  deleteMenuFile(owner, "bar", 1);
  replaceHours(owner, { restaurant: "Закрыто на ремонт" }, "0");
  const careful = applyRestaurantPresentation(owner, { variant: "full" });
  check("данные владельца не перезаписываются: свой файл не заменён, часы не затёрты", careful.menu.main!.startsWith("пропущено: файл уже загружен") && readMenuFile(owner, "main")!.content.equals(mine) && careful.hours.startsWith("пропущено") && readHours(owner).restaurant === "Закрыто на ремонт");
  check("ПОЗИЦИЯ, ОЧИЩЕННАЯ ВЛАДЕЛЬЦЕМ, не считается нетронутой: версия сохранилась, файл не возвращён, сценарий об этом говорит", careful.menu.bar!.includes("не возвращается") && readMenuSlot(owner, "bar").revision === 2 && readMenuSlot(owner, "bar").bytes === null && readMenuFile(owner, "bar") === null);
  check("нетронутая позиция при этом заполняется (завтраки), версия 1", careful.menu.breakfast === "применено" && readMenuSlot(owner, "breakfast").revision === 1);
  owner.close();

  const emptyDb = openRaw("a-presentation-empty.db");
  const none = applyRestaurantPresentation(emptyDb, { variant: "empty" });
  check("вариант «пусто» ничего не применяет: версии 0, часов и файлов нет", readHours(emptyDb).version === "0" && readMenuSlots(emptyDb).every((m) => m.revision === 0 && m.bytes === null) && none.hours.startsWith("не применялись"));
  const noMenu = applyRestaurantPresentation(emptyDb, { variant: "no-menu" });
  check("вариант «без PDF»: часы применены, позиции нет", noMenu.hours === "применено" && readMenuSlots(emptyDb).every((m) => m.bytes === null));
  emptyDb.close();
  const weeklyDb = openRaw("a-presentation-weekly.db");
  applyRestaurantPresentation(weeklyDb, { variant: "weekly" });
  const w = readHours(weeklyDb);
  check("вариант «по дням»: часы ресторана одной строкой по дням (в пределах 80 символов), завтрак — каждый день; два PDF (основное и бар)", w.restaurant === PRESENTATION_HOURS.weekly.restaurant && hoursLength(w.restaurant) <= HOURS_MAX && /Вс — выходной/.test(w.restaurant) && w.breakfast === "Ежедневно 07:30–11:00" && readMenuSlots(weeklyDb).filter((m) => m.bytes !== null).map((m) => m.slot).join() === "main,bar");
  weeklyDb.close();

  const bad = openRaw("a-presentation-bad.db");
  const brokenDir = path.join(WORK, "broken-pdf");
  fs.mkdirSync(brokenDir, { recursive: true });
  fs.copyFileSync(path.join(RESTAURANT_PDF_DIR, "manifest.json"), path.join(brokenDir, "manifest.json"));
  for (const m of PRESENTATION_MENUS) fs.writeFileSync(path.join(brokenDir, m.file), Buffer.concat([fs.readFileSync(path.join(RESTAURANT_PDF_DIR, m.file)), Buffer.from("\n% изменён")]));
  let refused = false;
  try {
    applyRestaurantPresentation(bad, { variant: "full", pdfDir: brokenDir });
  } catch {
    refused = true;
  }
  check("файл, не совпавший с манифестом, не применяется: отказ, позиции не тронуты", refused && readMenuSlots(bad).every((m) => m.bytes === null));
  bad.close();

  const nonScript = ["lib", "app", "components", "config"].flatMap((dir) => {
    const found: string[] = [];
    const walk = (d: string) => fs.readdirSync(d, { withFileTypes: true }).forEach((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : /\.(ts|tsx)$/.test(e.name) && /applyRestaurant|presentation\/restaurantData|presentation:restaurant/.test(read(path.join(d, e.name))) && found.push(path.join(d, e.name))));
    walk(dir);
    return found;
  });
  const bootstrap = ["lib/db.ts", "lib/db/firstRun.ts", "lib/db/migrate.ts", "scripts/ensure-admin.ts"].filter((f) => /applyRestaurant|\bpresentation\b/.test(read(f)));
  check("первый запуск, миграции, ensure-admin и код сайта презентационный набор не применяют и не импортируют", nonScript.length === 0 && bootstrap.length === 0, [...nonScript, ...bootstrap].join(", "));
  check("запуск стенда — только во временной базе: `scratchEnv` первым импортом, база создаётся во временной папке ОС", /^import "\.\/presentation\/scratchEnv"/.test(read("scripts/restaurant-presentation.ts")) && /os\.tmpdir\(\)/.test(read("scripts/restaurant-presentation.ts")) && !/data[\\/]hotel\.db/.test(stripComments(read("scripts/restaurant-presentation.ts"))));
}

// ── Часть Б: HTTP ─────────────────────────────────────────────────────────────────────────────

let port = 0;
let cookie = "";
let server: ChildProcess | null = null;
let serverLog = "";

interface Reply {
  status: number;
  headers: http.IncomingHttpHeaders;
  body: Buffer;
  text: string;
  json: Record<string, unknown>;
}

interface Options {
  json?: unknown;
  body?: Buffer;
  /** undefined — свой Origin; null — без заголовка; строка — чужой */
  origin?: string | null;
  headers?: Record<string, string>;
  noCookie?: boolean;
}

function req(method: string, url: string, options: Options = {}): Promise<Reply> {
  serverLog += `\n[проверка] ${method} ${url}\n`;
  return new Promise((resolve, reject) => {
    const payload = options.json !== undefined ? Buffer.from(JSON.stringify(options.json)) : options.body;
    const headers: Record<string, string> = { ...(options.headers ?? {}) };
    if (options.json !== undefined) headers["content-type"] = "application/json";
    if (payload) headers["content-length"] = String(payload.length);
    if (method !== "GET" && method !== "HEAD" && options.origin !== null) headers.origin = options.origin ?? `http://127.0.0.1:${port}`;
    if (cookie && !options.noCookie) headers.cookie = cookie;
    const request = http.request({ host: "127.0.0.1", port, method, path: url, headers }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (c: Buffer) => chunks.push(c));
      res.on("end", () => {
        const body = Buffer.concat(chunks);
        const text = body.toString("utf-8").replace(/<!-- -->/g, "");
        let json: Record<string, unknown> = {};
        try {
          json = JSON.parse(text);
        } catch {
          json = {};
        }
        const setCookie = res.headers["set-cookie"];
        if (setCookie && url.includes("/auth/login")) cookie = setCookie.map((c) => c.split(";")[0]).join("; ");
        resolve({ status: res.statusCode ?? 0, headers: res.headers, body, text, json });
      });
    });
    request.on("error", reject);
    request.end(payload);
  });
}

async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.listen(0, "127.0.0.1", () => {
      const { port: found } = probe.address() as net.AddressInfo;
      probe.close(() => resolve(found));
    });
    probe.on("error", reject);
  });
}

async function startServer(dbPath: string): Promise<void> {
  port = await freePort();
  server = spawn(path.join(BIN, "next"), ["dev", "-p", String(port), "-H", "127.0.0.1"], {
    env: env(dbPath, { PUBLIC_SITE_URL: `http://127.0.0.1:${port}`, NEXT_TELEMETRY_DISABLED: "1" }),
    detached: true,
  });
  server.stdout?.on("data", (d) => (serverLog += d));
  server.stderr?.on("data", (d) => (serverLog += d));
  const deadline = Date.now() + 120_000;
  while (Date.now() < deadline && server.exitCode === null) {
    if (/Ready in/.test(serverLog)) return;
    await sleep(500);
  }
  throw new Error(`Сервер проверки не поднялся.\n${serverLog.slice(-2000)}`);
}

function stopServer(): void {
  if (server?.pid && server.exitCode === null) {
    try {
      process.kill(-server.pid, "SIGTERM");
    } catch {
      // уже завершился
    }
  }
}

/** Видимый текст страницы: без скриптов, стилей и разметки; неразрывные пробелы — обычные */
const plain = (html: string) =>
  html
    .replace(/<script[\s\S]*?<\/script>/g, "")
    .replace(/<style[\s\S]*?<\/style>/g, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&")
    .replace(/ /g, " ")
    .replace(/\s+/g, " ")
    .trim();
const count = (text: string, needle: string) => text.split(needle).length - 1;

async function partHttp(): Promise<void> {
  console.log("\nЧасть Б. HTTP на `next dev` (временная база):");
  const dbPath = initSite("web");
  const withDb = <T,>(fn: (db: Database.Database) => T): T => readDb(dbPath, fn);
  await startServer(dbPath);
  try {
    // ── доступ
    const anonPut = await req("PUT", "/api/admin/restaurant/menu/main?revision=0", { body: pdf("x"), headers: { "content-type": "application/pdf" }, noCookie: true });
    const anonHours = await req("POST", "/api/admin/restaurant/hours", { json: { version: "0", restaurant: "x" }, noCookie: true });
    const anonDelete = await req("DELETE", "/api/admin/restaurant/menu/main?revision=0", { noCookie: true });
    check("без входа: загрузка, удаление и часы — 401", anonPut.status === 401 && anonDelete.status === 401 && anonHours.status === 401, `${anonPut.status}/${anonDelete.status}/${anonHours.status}`);
    const anonPage = await req("GET", "/admin/restaurant", { noCookie: true });
    check("админская страница без входа — перенаправление на вход, содержимого нет", [302, 303, 307, 308].includes(anonPage.status) && /\/admin\/login/.test(String(anonPage.headers.location)) && !anonPage.text.includes("Меню (PDF)"), `${anonPage.status} ${anonPage.headers.location}`);
    const login = await req("POST", "/api/admin/auth/login", { json: ADMIN });
    check("вход в админку", login.status === 200 && cookie !== "", String(login.status));

    const pdfHeaders = { "content-type": "application/pdf" };
    const badOrigin = await req("PUT", "/api/admin/restaurant/menu/main?revision=0", { body: pdf("x"), headers: pdfHeaders, origin: "http://evil.example" });
    const noOrigin = await req("PUT", "/api/admin/restaurant/menu/main?revision=0", { body: pdf("x"), headers: pdfHeaders, origin: null });
    const badOriginHours = await req("POST", "/api/admin/restaurant/hours", { json: { version: "0", restaurant: "x" }, origin: "http://evil.example" });
    const badOriginDelete = await req("DELETE", "/api/admin/restaurant/menu/main?revision=0", { origin: "http://evil.example" });
    check("чужой Origin и запрос без Origin — 403 на загрузку, часы и удаление; ничего не записано", [badOrigin, noOrigin, badOriginHours, badOriginDelete].every((r) => r.status === 403) && withDb((db) => db.prepare("SELECT COUNT(*) FROM restaurant_menu_slots").pluck().get()) === 0 && withDb((db) => db.prepare("SELECT COUNT(*) FROM restaurant_hours").pluck().get()) === 0, [badOrigin, noOrigin, badOriginHours, badOriginDelete].map((r) => r.status).join("/"));
    const wrongSlot = await req("PUT", "/api/admin/restaurant/menu/dessert?revision=0", { body: pdf("x"), headers: pdfHeaders });
    const wrongRevision = await Promise.all(["", "?revision=-1", "?revision=abc", "?revision=1.5"].map((q) => req("PUT", `/api/admin/restaurant/menu/main${q}`, { body: pdf("x"), headers: pdfHeaders })));
    check("неверная позиция — 404; нет версии или она не целое неотрицательное — 400", wrongSlot.status === 404 && wrongRevision.every((r) => r.status === 400), `${wrongSlot.status}/${wrongRevision.map((r) => r.status).join(",")}`);
    const extraKey = await req("POST", "/api/admin/restaurant/hours", { json: { version: "0", restaurant: "x", lol: 1 } });
    const wrongType = await req("POST", "/api/admin/restaurant/hours", { json: { version: "0", restaurant: ["Ежедневно"] } });
    const numberField = await req("POST", "/api/admin/restaurant/hours", { json: { version: "0", restaurant: 7 } });
    const noRestaurant = await req("POST", "/api/admin/restaurant/hours", { json: { version: "0", breakfast: "x" } });
    const noBody = await req("POST", "/api/admin/restaurant/hours", { body: Buffer.from("не json") });
    const oldRoute = await req("POST", "/api/admin/restaurant/schedule", { json: { version: "0", restaurant: [] } });
    check("часы: лишний ключ, не строка, нет обязательного поля, не JSON — 400; прежней ручки расписаний больше нет (404); ничего не записано", [extraKey, wrongType, numberField, noRestaurant, noBody].every((r) => r.status === 400) && oldRoute.status === 404 && withDb((db) => db.prepare("SELECT COUNT(*) FROM restaurant_hours").pluck().get()) === 0, [extraKey, wrongType, numberField, noRestaurant, noBody, oldRoute].map((r) => r.status).join("/"));
    const tooLongHttp = await req("POST", "/api/admin/restaurant/hours", { json: { version: "0", restaurant: "а".repeat(81) } });
    const tooLongBreakfast = await req("POST", "/api/admin/restaurant/hours", { json: { version: "0", restaurant: "Ежедневно 07:30–23:00", breakfast: "б".repeat(81) } });
    check("ограничения ввода на сервере: 81 символ — 400 invalid_fields по полю; верное поле при неверном соседнем не записывается; ничего не записано", tooLongHttp.status === 400 && tooLongHttp.json.error === "invalid_fields" && (tooLongHttp.json.fields as Record<string, string>).restaurant === "too_long" && tooLongBreakfast.status === 400 && (tooLongBreakfast.json.fields as Record<string, string>).breakfast === "too_long" && withDb((db) => db.prepare("SELECT COUNT(*) FROM restaurant_hours").pluck().get()) === 0);

    // ── пустая страница
    const empty = await req("GET", "/restaurant");
    const emptyText = plain(empty.text);
    check("страница без данных владельца: 200, H1, нет меню и кнопки «Посмотреть меню», нет часов и нет «В здании отеля» в Hero; ресторан остался (о ресторане, завтрак, галерея)", empty.status === 200 && /<h1[^>]*>[^<]*Ресторан отеля/.test(empty.text.replace(/ /g, " ")) && !empty.text.includes('id="restaurant-menu"') && !emptyText.includes("Посмотреть меню") && !/\d{1,2}:\d{2}/.test(emptyText.replace(/\+7[^А-Яа-я]*/g, "")) && !emptyText.includes("В здании отеля") && emptyText.includes("Светлый зал в здании отеля") && emptyText.includes("Завтрак без спешки") && emptyText.includes("Фотогалерея"));
    check("секции «Перед визитом» нет; секции идут Hero → О ресторане → Завтрак → Фотогалерея → блок связи; подписей фактов нет", !emptyText.includes("Перед визитом") && !/Время работы|Время завтрака|Формат подачи|Добавляется к заявке|Расположение В здании/.test(emptyText) && ["РЕСТОРАН", "О РЕСТОРАНЕ", "УТРО В РЕСТОРАНЕ", "Фотогалерея", "Планируете посетить ресторан?"].map((t) => emptyText.indexOf(t)).every((pos, i, arr) => pos >= 0 && (i === 0 || pos > arr[i - 1]!)), emptyText.slice(0, 300));
    const ctaHtml = /<section aria-labelledby="restaurant-contact-heading"[\s\S]*?<\/section>/.exec(empty.text)?.[0] ?? "";
    check("«Забронировать стол» в Hero — tel: на основной телефон отеля (подразделение не назначено); блок связи «Планируете посетить ресторан?» с точным текстом, «Позвонить» (tel:), Telegram и WhatsApp; без столика, фото и номера на виду", /href="tel:\+?\d+"/.test(empty.text) && count(emptyText, "Забронировать стол") === 1 && plain(ctaHtml).includes("Планируете посетить ресторан?") && plain(ctaHtml).includes("Уточните часы работы, меню и другие вопросы перед посещением.") && plain(ctaHtml).includes("Позвонить") && /href="tel:\+?\d+"/.test(ctaHtml) && /href="https:\/\/t\.me\//.test(ctaHtml) && /href="https:\/\/wa\.me\//.test(ctaHtml) && !plain(ctaHtml).includes("Забронировать стол") && !plain(ctaHtml).includes("+7 900") && ctaHtml.length > 0 && !/<img|background-image|url\(/.test(ctaHtml));
    const html = empty.text.replace(/%2F/gi, "/").replace(/&amp;/g, "&");
    check("фотографии по ролям на странице: hero, about, breakfast, gallery-1…5; cta.png нигде не подключён; чужих нет", ["hero", "about", "breakfast", "gallery-1", "gallery-2", "gallery-3", "gallery-4", "gallery-5"].every((name) => count(html, `/images/restaurant/${name}.png`) >= 1) && !html.includes("/images/restaurant/cta.png") && !/coffee-shop|services\/breakfest/.test(html));
    check("завтрак: label «УТРО В РЕСТОРАНЕ», текст без «ежедневно», факты «Шведский стол» и «Можно добавить к бронированию» (услуга завтрака включена в форме заявки), ссылка на «Услуги», без «включён»; публичных пометок «Пример/ДЕМО/тест» нет", emptyText.includes("Горячие блюда, свежая выпечка, фрукты и кофе. Завтрак подаётся в ресторане отеля.") && emptyText.includes("Шведский стол") && emptyText.includes("Можно добавить к бронированию") && !emptyText.includes("Дополнительная услуга") && emptyText.includes("Стоимость и условия — в разделе «Услуги»") && !/включ[её]н|бесплатн/i.test(emptyText) && !/Пример|ДЕМО|DEMO|Демонстрац|тестов/i.test(emptyText) && !/подаётся ежедневно/i.test(emptyText));
    const setBreakfastActive = (active: 0 | 1) => {
      const writer = new Database(dbPath, { timeout: 20_000 });
      writer.prepare("UPDATE services SET is_active = ? WHERE id = 'breakfast'").run(active);
      writer.close();
    };
    const wasActive = withDb((db) => db.prepare("SELECT is_active FROM services WHERE id = 'breakfast'").pluck().get());
    setBreakfastActive(0);
    const notBookable = plain((await req("GET", "/restaurant")).text);
    setBreakfastActive(1);
    const bookableAgain = plain((await req("GET", "/restaurant")).text);
    check("условие завтрака читает форму заявки: услуга выключена — «Можно заказать дополнительно», включена — «Можно добавить к бронированию»; форма заявки не меняется (проверка только читает)", wasActive === 1 && notBookable.includes("Можно заказать дополнительно") && !notBookable.includes("Можно добавить к бронированию") && bookableAgain.includes("Можно добавить к бронированию") && !bookableAgain.includes("Можно заказать дополнительно"));
    check("галерея: пять превью, каждое открывает просмотр; «Смотреть все фото» нет (все кадры уже на странице)", count(empty.text, 'aria-haspopup="dialog"') === 5 && !emptyText.includes("Смотреть все фото"));
    const nav = await req("GET", "/restaurant");
    check("шапка и подвал содержат ссылку «Ресторан» (раздел доступен)", nav.text.includes('href="/restaurant"'));

    // ── часы
    const s1 = await req("POST", "/api/admin/restaurant/hours", { json: { version: "0", restaurant: "  Ежедневно 07:30–23:00 ", breakfast: "Ежедневно 07:30–11:00" } });
    check("сохранение двух полей: 200, версия «1», текст нормализован", s1.status === 200 && s1.json.version === "1" && s1.json.restaurant === "Ежедневно 07:30–23:00" && s1.json.breakfast === "Ежедневно 07:30–11:00", JSON.stringify(s1.json));
    const page1 = await req("GET", "/restaurant");
    const t1 = plain(page1.text);
    const heroText1 = t1.slice(t1.indexOf("Ресторан отеля"), t1.indexOf("О РЕСТОРАНЕ"));
    const breakfastText1 = t1.slice(t1.indexOf("УТРО В РЕСТОРАНЕ"), t1.indexOf("Меню") > 0 ? t1.indexOf("Фотогалерея") : undefined);
    check("публичное отображение без сборки: в Hero — «Ежедневно 07:30–23:00» (порядок: описание → часы → кнопки), в блоке завтрака — «Ежедневно 07:30–11:00»; часов завтрака в Hero и «Перед визитом» нет", heroText1.includes("Ежедневно 07:30–23:00") && heroText1.indexOf("встреч в течение дня.") < heroText1.indexOf("Ежедневно 07:30–23:00") && !heroText1.includes("07:30–11:00") && breakfastText1.includes("Ежедневно 07:30–11:00") && !breakfastText1.includes("07:30–23:00") && count(t1, "Ежедневно 07:30–23:00") === 1 && count(t1, "Ежедневно 07:30–11:00") === 1 && !t1.includes("Перед визитом") && !/Время работы|Время завтрака|Завтрак 07:30/.test(t1), heroText1.slice(0, 300));
    const about1 = await req("GET", "/about");
    const aboutText = plain(about1.text);
    check("карточка «Ресторан» на /about — слова и фото из источника ресторана, ссылка на /restaurant; часов и телефона в ней нет", about1.status === 200 && aboutText.includes("Светлый зал отеля для спокойных завтраков и встреч в течение дня.") && aboutText.includes("Подробнее о ресторане") && /href="\/restaurant"/.test(about1.text) && !aboutText.includes("07:30–23:00"));

    const s2 = await req("POST", "/api/admin/restaurant/hours", { json: { version: "1", restaurant: "25:61 когда <b>угодно</b> & «так»", breakfast: "Пн–Пт 07:30–11:00, Сб–Вс 08:00–12:00" } });
    const page2 = await req("GET", "/restaurant");
    const t2 = plain(page2.text);
    check("текст не интерпретируется и показывается как есть, без разметки: «25:61 когда <b>угодно</b> & «так»» выводится буквально (экранирован), завтрак — как введён", s2.status === 200 && s2.json.version === "2" && page2.text.includes("25:61 когда &lt;b&gt;угодно&lt;/b&gt; &amp; «так»") && !/<b>угодно<\/b>/.test(page2.text) && t2.includes("Пн–Пт 07:30–11:00, Сб–Вс 08:00–12:00"));
    const before = withDb((db) => JSON.stringify(db.prepare("SELECT * FROM restaurant_hours").all()));
    const stale = await req("POST", "/api/admin/restaurant/hours", { json: { version: "1", restaurant: "Мой вариант", breakfast: "Мой вариант" } });
    check("конфликт двух вкладок: устаревшая версия — 409 stale с актуальными значениями; сохранённое не затёрто", stale.status === 409 && stale.json.error === "stale" && stale.json.version === "2" && stale.json.restaurant === "25:61 когда <b>угодно</b> & «так»" && withDb((db) => JSON.stringify(db.prepare("SELECT * FROM restaurant_hours").all())) === before);
    const third = await req("POST", "/api/admin/restaurant/hours", { json: { version: "2", restaurant: "Ежедневно 10:00–22:00", breakfast: "" } });
    const replaceStale = await req("POST", "/api/admin/restaurant/hours", { json: { version: "2", restaurant: "Мой вариант", breakfast: "Мой вариант" } });
    check("замена по версии из ответа: если между конфликтом и заменой была ТРЕТЬЯ запись, замены нет (409), версия в ответе — новая, чужая запись не затёрта", third.status === 200 && third.json.version === "3" && replaceStale.status === 409 && replaceStale.json.version === "3" && replaceStale.json.restaurant === "Ежедневно 10:00–22:00");
    const replaceOk = await req("POST", "/api/admin/restaurant/hours", { json: { version: "3", restaurant: "Мой вариант", breakfast: "Мой вариант" } });
    check("замена по актуальной версии проходит", replaceOk.status === 200 && replaceOk.json.restaurant === "Мой вариант" && replaceOk.json.version === "4");
    const clearOne = await req("POST", "/api/admin/restaurant/hours", { json: { version: "4", restaurant: "Мой вариант", breakfast: "" } });
    const t3 = plain((await req("GET", "/restaurant")).text);
    const breakfast3 = t3.slice(t3.indexOf("УТРО В РЕСТОРАНЕ"), t3.indexOf("Фотогалерея"));
    check("очистка часов завтрака: поле пусто — факта часов завтрака на странице нет и пустого места нет (остаются «Шведский стол» и условие); часы ресторана на месте", clearOne.status === 200 && clearOne.json.breakfast === "" && breakfast3.includes("Шведский стол") && breakfast3.includes("Можно добавить к бронированию") && !breakfast3.includes("Мой вариант") && t3.includes("Мой вариант"));
    const clearAll = await req("POST", "/api/admin/restaurant/hours", { json: { version: "5", restaurant: "", breakfast: "" } });
    const t4 = plain((await req("GET", "/restaurant")).text);
    check("очистка обоих полей — 200: часов на странице нет, ничего не превращается в «закрыто»; строка остаётся (версия 6)", clearAll.status === 200 && clearAll.json.version === "6" && !/Мой вариант|\d{1,2}:\d{2}/.test(t4.replace(/\+7[^А-Яа-я]*/g, "")) && !/Закрыто|выходной/.test(t4) && withDb((db) => db.prepare("SELECT COUNT(*) FROM restaurant_hours").pluck().get()) === 1);
    // вернуть часы для следующих проверок
    await req("POST", "/api/admin/restaurant/hours", { json: { version: "6", restaurant: "Ежедневно 07:30–23:00", breakfast: "Ежедневно 07:30–11:00" } });

    // ── меню
    const menuCards = (html: string) => (html.match(/href="\/restaurant\/menu\/(?:main|breakfast|bar)\.pdf\?download=1"/g) ?? []).length;
    const main1 = pdf("hot-main-1", 4000);
    const up = await req("PUT", "/api/admin/restaurant/menu/main?revision=0", { body: main1, headers: pdfHeaders });
    check("загрузка меню: 200, версия 1, размер — фактический", up.status === 200 && (up.json.menu as { revision: number; bytes: number }).revision === 1 && (up.json.menu as { bytes: number }).bytes === main1.length, JSON.stringify(up.json));
    const pageMenu = await req("GET", "/restaurant");
    const tm = plain(pageMenu.text);
    check("меню: одна позиция — секция «Меню» с ОДНОЙ карточкой «Основное меню» (фактический размер) и кнопка «Посмотреть меню» с якорем; остальные позиции не показаны", pageMenu.text.includes('id="restaurant-menu"') && tm.includes("Основное меню") && tm.includes(`PDF · ${formatDocumentSize(main1.length)}`) && tm.includes("Посмотреть меню") && pageMenu.text.includes('href="#restaurant-menu"') && !tm.includes("Барная карта") && menuCards(pageMenu.text) === 1 && /href="\/restaurant\/menu\/main\.pdf\?download=1"/.test(pageMenu.text));
    const file1 = await req("GET", "/restaurant/menu/main.pdf");
    const etag1 = String(file1.headers.etag);
    check("публичный адрес: 200 application/pdf, inline, ETag = sha256, байты совпадают, no-cache", file1.status === 200 && file1.headers["content-type"] === "application/pdf" && /^inline;/.test(String(file1.headers["content-disposition"])) && etag1 === `"${sha(main1)}"` && file1.body.equals(main1) && file1.headers["cache-control"] === "no-cache", String(file1.headers["content-disposition"]));
    const dl = await req("GET", "/restaurant/menu/main.pdf?download=1");
    const head = await req("HEAD", "/restaurant/menu/main.pdf");
    const notModified = await req("GET", "/restaurant/menu/main.pdf", { headers: { "if-none-match": etag1 } });
    check("?download=1 — attachment; HEAD без тела; повторный запрос с ETag — 304 без тела", /^attachment;/.test(String(dl.headers["content-disposition"])) && dl.body.equals(main1) && head.status === 200 && head.body.length === 0 && notModified.status === 304 && notModified.body.length === 0);

    const main2 = pdf("hot-main-2", 12000);
    const rep = await req("PUT", "/api/admin/restaurant/menu/main?revision=1", { body: main2, headers: pdfHeaders });
    const file2 = await req("GET", "/restaurant/menu/main.pdf");
    const oldTag = await req("GET", "/restaurant/menu/main.pdf", { headers: { "if-none-match": etag1 } });
    check("замена: версия 2; ТОТ ЖЕ адрес отдаёт новый файл; старый ETag больше не 304", rep.status === 200 && (rep.json.menu as { revision: number }).revision === 2 && file2.body.equals(main2) && file2.headers.etag === `"${sha(main2)}"` && oldTag.status === 200 && oldTag.body.equals(main2));
    const notPdf = await req("PUT", "/api/admin/restaurant/menu/main?revision=2", { body: Buffer.from("это просто текст, а не PDF".repeat(40)), headers: pdfHeaders });
    const cut = pdf("cut", 3000);
    const truncated = await req("PUT", "/api/admin/restaurant/menu/main?revision=2", { body: cut.subarray(0, Math.floor(cut.length / 2)), headers: pdfHeaders });
    const empty0 = await req("PUT", "/api/admin/restaurant/menu/main?revision=2", { body: Buffer.alloc(0), headers: pdfHeaders });
    const huge = await req("PUT", "/api/admin/restaurant/menu/main?revision=2", { body: Buffer.concat([pdf("huge"), Buffer.alloc(MAX_DOCUMENT_BYTES + 100, 0x20)]), headers: pdfHeaders });
    const afterFails = await req("GET", "/restaurant/menu/main.pdf");
    check("неудачная замена (не PDF — 422, обрезанный — 422, пустой — 400, больше 10 МБ — 413) оставляет прежний файл и версию 2", notPdf.status === 422 && truncated.status === 422 && empty0.status === 400 && huge.status === 413 && afterFails.body.equals(main2) && withDb((db) => db.prepare("SELECT revision FROM restaurant_menu_slots WHERE slot = 'main'").pluck().get()) === 2, `${notPdf.status}/${truncated.status}/${empty0.status}/${huge.status}`);
    const staleReplace = await req("PUT", "/api/admin/restaurant/menu/main?revision=1", { body: pdf("late"), headers: pdfHeaders });
    check("замена по устаревшей версии — 409 stale с актуальным состоянием позиции; файл прежний", staleReplace.status === 409 && staleReplace.json.error === "stale" && (staleReplace.json.menu as { revision: number }).revision === 2 && (await req("GET", "/restaurant/menu/main.pdf")).body.equals(main2));

    const parallel = await Promise.all([
      req("PUT", "/api/admin/restaurant/menu/bar?revision=0", { body: pdf("p1"), headers: pdfHeaders }),
      req("PUT", "/api/admin/restaurant/menu/bar?revision=0", { body: pdf("p2"), headers: pdfHeaders }),
    ]);
    check("две одновременные загрузки в пустую позицию: одна 200, другая 409", parallel.map((r) => r.status).sort().join() === "200,409", parallel.map((r) => r.status).join());
    const twoPage = await req("GET", "/restaurant");
    check("меню: две позиции (основное меню и барная карта) — две карточки, порядок «Основное меню», затем «Барная карта»", menuCards(twoPage.text) === 2 && plain(twoPage.text).indexOf("Основное меню (PDF") < plain(twoPage.text).indexOf("Барная карта (PDF") && !plain(twoPage.text).includes("Завтраки (PDF"));
    const bfast = pdf("breakfast", 700);
    await req("PUT", "/api/admin/restaurant/menu/breakfast?revision=0", { body: bfast, headers: pdfHeaders });
    const threeHtml = (await req("GET", "/restaurant")).text;
    const three = plain(threeHtml);
    check("меню: три позиции — три карточки, порядок «Основное меню», «Завтраки», «Барная карта»", menuCards(threeHtml) === 3 && three.indexOf("Основное меню (PDF") > 0 && three.indexOf("Основное меню (PDF") < three.indexOf("Завтраки (PDF") && three.indexOf("Завтраки (PDF") < three.indexOf("Барная карта (PDF"), three.slice(three.indexOf("Меню"), three.indexOf("Меню") + 300));

    const del = await req("DELETE", "/api/admin/restaurant/menu/main?revision=2");
    const gone = await req("GET", "/restaurant/menu/main.pdf");
    const goneTag = await req("GET", "/restaurant/menu/main.pdf", { headers: { "if-none-match": `"${sha(main2)}"` } });
    check("удаление: 200, версия 3; адрес — 404, в том числе вместо 304 по старому ETag", del.status === 200 && (del.json.menu as { revision: number }).revision === 3 && gone.status === 404 && goneTag.status === 404);
    const delAgain = await req("DELETE", "/api/admin/restaurant/menu/main?revision=3");
    const delStale = await req("DELETE", "/api/admin/restaurant/menu/breakfast?revision=7");
    check("удалять нечего — 404 empty; удаление по неверной версии — 409", delAgain.status === 404 && delAgain.json.error === "empty" && delStale.status === 409 && delStale.json.error === "stale");
    const reuploadOld = await req("PUT", "/api/admin/restaurant/menu/main?revision=0", { body: pdf("again"), headers: pdfHeaders });
    const reuploadOld2 = await req("PUT", "/api/admin/restaurant/menu/main?revision=2", { body: pdf("again"), headers: pdfHeaders });
    const reupload = await req("PUT", "/api/admin/restaurant/menu/main?revision=3", { body: main1, headers: pdfHeaders });
    check("версия не откатывается: загрузка по 0 и 2 после удаления — 409; по 3 — 200 и версия 4", reuploadOld.status === 409 && reuploadOld2.status === 409 && reupload.status === 200 && (reupload.json.menu as { revision: number }).revision === 4);
    for (const slot of ["main", "breakfast", "bar"]) await req("DELETE", `/api/admin/restaurant/menu/${slot}?revision=${withDb((db) => db.prepare("SELECT revision FROM restaurant_menu_slots WHERE slot = ?").pluck().get(slot))}`);
    const noMenu = await req("GET", "/restaurant");
    check("меню: ноль позиций (удалены все PDF) — секции меню и кнопки «Посмотреть меню» нет, страница ресторана жива (200)", noMenu.status === 200 && menuCards(noMenu.text) === 0 && !noMenu.text.includes('id="restaurant-menu"') && !plain(noMenu.text).includes("Посмотреть меню") && plain(noMenu.text).includes("Фотогалерея"));
    const unknown = await Promise.all(["dessert.pdf", "main.txt", "main", "Main.pdf", "main.pdf.exe", "%2e%2e%2fmain.pdf"].map((n) => req("GET", `/restaurant/menu/${n}`)));
    check("неизвестные и искажённые имена — 404", unknown.every((r) => r.status === 404), unknown.map((r) => r.status).join());

    // ── отделение от «Гостям»
    await req("PUT", "/api/admin/restaurant/menu/main?revision=5", { body: main1, headers: pdfHeaders });
    const docSeed = new Database(dbPath, { timeout: 20_000 });
    const docContent = pdf("legal-doc", 1500);
    const created = createLegacyDocument(docSeed, "Условия бронирования", docContent);
    docSeed.prepare("UPDATE documents SET is_published = 1").run();
    docSeed.close();
    const docId = created.id;
    const docsBefore = withDb((db) => JSON.stringify(db.prepare("SELECT id, title, bytes, sha256, is_published, purpose, revision FROM documents ORDER BY id").all()));
    const guests = plain((await req("GET", "/guests")).text);
    const legalAdmin = plain((await req("GET", "/admin/legal")).text);
    check("меню нет на странице «Гостям» и в админке «Реквизиты и документы»; юридический документ там есть", !/Основное меню|Барная карта|Завтраки \(PDF/.test(guests) && !/Основное меню|Барная карта/.test(legalAdmin) && guests.includes("Условия бронирования") && legalAdmin.includes("Условия бронирования"));
    const docViaMenu = await req("GET", `/restaurant/menu/${docId}.pdf`);
    const menuViaDoc = await req("GET", "/documents/main.pdf");
    const docOk = await req("GET", `/documents/${docId}.pdf`);
    check("адреса не пересекаются: документ по адресу меню — 404, меню по адресу документов — 404; файлов по адресу /documents/ больше нет", docViaMenu.status === 404 && menuViaDoc.status === 404 && docOk.status !== 200, `${docViaMenu.status} ${menuViaDoc.status} ${docOk.status}`);
    await req("PUT", "/api/admin/restaurant/menu/main?revision=6", { body: pdf("changed"), headers: pdfHeaders });
    check("операции с меню не изменили ни одного поля документов", withDb((db) => JSON.stringify(db.prepare("SELECT id, title, bytes, sha256, is_published, purpose, revision FROM documents ORDER BY id").all())) === docsBefore);

    // ── админская страница
    const admin = await req("GET", "/admin/restaurant");
    const at = plain(admin.text);
    const adminHtml = admin.text;
    check("админская страница: короткие тексты как заданы — верх, «Меню (PDF)» и «Часы работы»; три позиции меню; два поля часов с подписями и подсказками; старых длинных пояснений и редактора расписаний нет", admin.status === 200 && at.includes("Здесь можно заменить PDF-меню и изменить часы работы ресторана и завтрака. Остальной контент страницы настраивает студия.") && at.includes("До 3 PDF-файлов. Они отображаются на странице ресторана и открываются в браузере. Если файлов нет, блок «Меню» скрывается.") && at.includes("Укажите часы работы ресторана и время завтрака так, как их должны видеть гости на сайте.") && at.includes("Основное меню") && at.includes("Завтраки") && at.includes("Барная карта") && at.includes("Часы работы ресторана") && at.includes("Часы завтрака") && adminHtml.includes('placeholder="Ежедневно 07:30–23:00"') && adminHtml.includes('placeholder="Ежедневно 07:30–11:00"') && at.includes("Сохранить часы") && !/Каждый день|По дням недели|Не указано|Круглосуточно|Работает с|адрес на сайте|не связаны с документами|вручную|Праздничных/.test(at) && !at.includes("Кнопка «Забронировать стол» на сайте скрыта") && (adminHtml.match(/<input[^>]*id="restaurant-hours-/g) ?? []).length === 2 && !/<select/.test(adminHtml.slice(adminHtml.indexOf("Часы работы"))));
    check("админка: нет выбора подразделения, канала связи, текстов и фото", !/подразделен|Telegram|WhatsApp|Фотограф/.test(at) && !at.includes("Загрузить фото"));
    const hoursValues = withDb((db) => db.prepare("SELECT restaurant, breakfast FROM restaurant_hours").get() as { restaurant: string; breakfast: string });
    check("поля часов в админке показывают сохранённые значения как есть", adminHtml.includes(`value="${hoursValues.restaurant}"`) && adminHtml.includes(`value="${hoursValues.breakfast}"`), JSON.stringify(hoursValues));
    const adminNav = await req("GET", "/admin");
    check("в навигации админки есть пункт «Ресторан»", /href="\/admin\/restaurant"/.test(adminNav.text));
    const prior = withDb((db) => JSON.stringify([db.prepare("SELECT COUNT(*) FROM documents").pluck().get(), db.prepare("SELECT COUNT(*) FROM restaurant_menu_slots").pluck().get()]));
    check("после всех операций: документов 1, позиций меню в таблице 3 (строки не исчезают)", prior === "[1,3]", prior);

    await partAdminUi(dbPath, withDb);
  } finally {
    stopServer();
  }
}

/**
 * Настоящий путь «кнопка → выбор файла → запрос → обновление строки» в своём headless Chrome (scripts/restaurantUiDrive.ts). API-проверки
 * выше этот путь не ходят: прежняя кнопка «Загрузить» могла не работать, пока PUT-ручка отвечала верно. Диалог ОС подставляется
 * перехватом; сам системный диалог остаётся ручной проверкой. Нет Chrome — шаг пропущен и это сказано, а не засчитано.
 */
async function partAdminUi(dbPath: string, withDb: <T>(fn: (db: Database.Database) => T) => T): Promise<void> {
  if (!findChrome()) {
    console.log("  ⚠ Chrome не найден — проверка настоящей кнопки загрузки пропущена (не засчитана)");
    return;
  }
  const first = pdf("ui-first");
  const second = pdf("ui-second", 2048);
  const notPdf = Buffer.from("это не PDF");
  const files = { first: path.join(WORK, "ui-first.pdf"), second: path.join(WORK, "ui-second.pdf"), notPdf: path.join(WORK, "ui-not-a-pdf.pdf") };
  fs.writeFileSync(files.first, first);
  fs.writeFileSync(files.second, second);
  fs.writeFileSync(files.notPdf, notPdf);
  const [cookieName, ...cookieRest] = cookie.split(";")[0]!.split("=");
  const base = `http://127.0.0.1:${port}`;
  const session = await startUiSession([{ name: cookieName!, value: cookieRest.join("="), url: base }]);
  try {
    const slot = "bar";
    const button = `button[data-menu-upload=${slot}]`;
    const row = () => session.evaluate<string>(`document.querySelector(${JSON.stringify(button)}).closest("li").innerText.replace(/\\s+/g, " ")`);
    const stored = () => withDb((db) => db.prepare("SELECT length(content) AS n, sha256, revision FROM restaurant_menu_slots WHERE slot = ?").get(slot) as { n: number | null; sha256: string | null; revision: number });
    const served = async () => (await req("GET", `/restaurant/menu/${slot}.pdf`)).body;
    const pick = async (file: string) => {
      const chooser = await session.click(button);
      if (!chooser) return { chooser: false, puts: 0 };
      await session.choose(chooser, [file]);
      for (let attempt = 0; attempt < 30; attempt++) {
        await sleep(300);
        if (session.putCount() > 0 && !(await session.evaluate<boolean>(`document.querySelector(${JSON.stringify(button)}).disabled`))) break;
      }
      return { chooser: true, puts: session.putCount() };
    };

    await session.open(`${base}/admin/restaurant`);
    const startedEmpty = stored().n === null;
    // черновик часов, который PDF-действия не должны сбросить
    await session.evaluate(`(() => { const input = [...document.querySelectorAll("input")].find((el) => el.type !== "file" && el.type !== "hidden"); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, "ЧЕРНОВИК 09:00–10:00"); input.dispatchEvent(new Event("input", { bubbles: true })); })()`);
    const draft = () => session.evaluate<string>(`[...document.querySelectorAll("input")].find((el) => el.type !== "file" && el.type !== "hidden").value`);

    const cancelChooser = await session.click(button);
    if (cancelChooser) await session.choose(cancelChooser, []);
    await sleep(600);
    const afterCancel = { puts: session.putCount(), same: stored().sha256 };
    check("UI: нажатие кнопки открывает выбор PDF; отмена выбора ничего не отправляет и не меняет файл", cancelChooser !== null && afterCancel.puts === 0, JSON.stringify(afterCancel));

    const beforeFirst = stored();
    const r1 = await pick(files.first);
    const s1 = stored();
    check(`UI: файл из выбора уходит в нужную позицию (${startedEmpty ? "загрузка в пустую" : "замена"}); в базе новый файл, версия выросла, строка показывает свежие данные`, r1.chooser && r1.puts === 1 && s1.n === first.length && s1.revision === beforeFirst.revision + 1 && (await row()).includes(formatDocumentSize(first.length)) && /загружен|заменён/.test(await row()), JSON.stringify({ r1, s1, row: await row() }));
    check("UI: по постоянному адресу сразу отдаётся загруженное содержимое", (await served()).equals(first));
    check("UI: PDF-действия не сбросили несохранённый черновик часов", (await draft()) === "ЧЕРНОВИК 09:00–10:00", await draft());

    const r2 = await pick(files.second);
    check("UI: замена другим PDF — новая версия, тот же адрес отдаёт новое содержимое", r2.puts === 1 && stored().n === second.length && stored().revision === s1.revision + 1 && (await served()).equals(second), JSON.stringify({ r2, s: stored() }));

    const r3 = await pick(files.notPdf);
    check("UI: файл, не являющийся PDF, — понятная ошибка в строке, прежний файл не изменён, версия та же", r3.puts === 1 && stored().revision === s1.revision + 1 && (await served()).equals(second) && /не PDF/i.test(await row()), JSON.stringify({ r3, row: await row() }));

    const r4 = await pick(files.second);
    check("UI: после ошибки тот же файл можно выбрать снова — повтор проходит (выбор не залипает)", r4.chooser && r4.puts === 1 && stored().revision === s1.revision + 2 && (await served()).equals(second), JSON.stringify({ r4, s: stored() }));
    const r5 = await pick(files.second);
    check("UI: тот же самый файл подряд ещё раз — тоже отправляется", r5.chooser && r5.puts === 1 && stored().revision === s1.revision + 3, JSON.stringify({ r5, s: stored() }));
    check("UI: черновик часов цел после всех действий", (await draft()) === "ЧЕРНОВИК 09:00–10:00");

    const dbHours = withDb((db) => db.prepare("SELECT COUNT(*) FROM restaurant_hours").pluck().get());
    check("UI: черновик часов не записан в базу сам (только явное «Сохранить часы»)", !withDb((db) => JSON.stringify(db.prepare("SELECT * FROM restaurant_hours").all())).includes("ЧЕРНОВИК"), String(dbHours));
  } finally {
    await session.close();
    void dbPath;
  }
}

// ── Запуск ────────────────────────────────────────────────────────────────────────────────────

async function main(): Promise<void> {
  const workerTask = process.argv.find((a) => a.startsWith("--worker="))?.slice("--worker=".length);
  if (workerTask) {
    const db = process.argv.find((a) => a.startsWith("--db="))!.slice("--db=".length);
    const arg = JSON.parse(process.argv.find((a) => a.startsWith("--arg="))?.slice("--arg=".length) ?? "{}") as Record<string, unknown>;
    await runWorker(workerTask, db, arg);
    return;
  }
  try {
    partHoursLogic();
    partConstraints();
    await partHoursWrite();
    await partMenuWrite();
    partPage();
    partServe();
    partSeparation();
    await partOldDatabase();
    await partMigration();
    await partBackup();
    partSources();
    partPresentation();
    if (!SKIP_HTTP) await partHttp();
  } finally {
    stopServer();
    fs.rmSync(WORK, { recursive: true, force: true });
  }
  if (failures.length > 0) {
    console.error(`\nПровалено проверок: ${failures.length}`);
    for (const failure of failures) console.error(`  - ${failure}`);
    process.exit(1);
  }
  console.log("\nВсё в порядке.");
}

main().catch((error) => {
  stopServer();
  console.error(error);
  process.exit(1);
});
