import "./guestsCheckEnv"; // ПЕРВЫМ: пути базы и media — во временную папку до любого импорта `@/lib/db`
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { guestsPageConfig } from "@/config/guests-page.config";
import { siteConfig } from "@/config/site.config";
import {
  createDocument,
  deleteDocument,
  getDocumentMeta,
  getPublishedDocumentByPurpose,
  listDocuments,
  listPublishedDocuments,
  readDocumentFile,
  reorderDocuments,
  replaceDocumentFile,
  updateDocument,
} from "@/lib/db/documents";
import {
  clearLegalDetails,
  normalizeLegal,
  readLegalDetails,
  readLegalVersion,
  saveLegalDetails,
} from "@/lib/db/legalDetails";
import { LegalDetailsHandoffRefusal, handoffLegalDetails } from "@/lib/db/legalDetailsHandoff";
import { hotelContactsSeed } from "@/config/site.config";
import { MAX_DOCUMENTS, MAX_DOCUMENT_BYTES, checkPdfBytes, contentDisposition, documentFileName, formatDocumentSize } from "@/lib/documentFile";
import { activeDocumentUploads, receiveDocument } from "@/lib/documentUpload";
import { resolveGuestsPage, type GuestsPageConfig } from "@/lib/guestsPage";
import { SECTION_HAS_PAGE } from "@/lib/sitePages";
import { legalFooterLine, legalRequisiteGroups, legalRequisiteRows } from "@/lib/legal";
import { buildRequisitesView } from "@/lib/requisitesView";
import { checkLegalDetails, type LegalFormValues } from "@/lib/legalDetailsFields";
import type { HotelContacts, LegalDetails, SiteSectionKey } from "@/types";
import { makeDemoPdf } from "./demoPdf";
import { PRESENTATION_PDF_DIR, applyPresentationDataset } from "./presentation/apply";
import { PRESENTATION_DOCUMENTS, PRESENTATION_LEGAL, buildDocumentHtml } from "./presentation/data";

/**
 * Страница «Гостям», реквизиты и PDF-документы (/guests, /admin/legal, /documents/<id>.pdf).
 *
 *   npm run check:guests
 *
 * ВСЕ БАЗЫ, ПАПКИ И СЕРВЕР — ВО ВРЕМЕННОЙ ПАПКЕ ОС. Рабочая база и media не открываются: путей из .env и
 * DATABASE_PATH скрипт не берёт, свои задаёт сам до запуска любого кода, открывающего базу (scripts/guestsCheckEnv.ts —
 * первым импортом: чистый `@/lib/legal` через контакты отеля тянет `@/lib/db`). Писем нет
 * (MAIL_PREVIEW_DIR во временной папке, SMTP нерабочий). Сервер — `next dev` на свободном порту со своей
 * папкой сборки `tmp/guests-check/next`, рядом с обычным `npm run dev` и другими проверками.
 *
 * Часть А — без сервера, на чистых модулях и новых базах:
 *  1. проверка PDF по содержимому (имя и тип не важны; обрезанные, чужие форматы, версии);
 *  2. приём тела: размер по реально прочитанным байтам, ложный и отсутствующий Content-Length, простой, общий
 *     срок, отмена клиентом, ошибка источника, занятые слоты; слот освобождается при любом исходе;
 *  3. запись документов: скрытый по умолчанию, лимит, версии, уникальное назначение (в том числе у скрытых)
 *     и явный перенос, замена, удаление, порядок (две перестановки при одном составе), ограничения таблицы;
 *     списки читают только метаданные (по тексту запросов);
 *  4. гонки в разных процессах: 21-й документ, назначение, две замены с одной версией, замена против
 *     удаления, восемь открытий одной новой базы разом (реквизиты переносятся один раз);
 *  5. реквизиты: перенос без потерь (ООО, ИП), уже заведённое не переписывается, очистка не возвращается
 *     из конфига, повторное заполнение, версия не даёт устаревшей форме затереть новое, проверка полей;
 *  6. разбор страницы: пустые секции и якоря скрыты, факты заезда из stayPolicy (литералов нет), примеры;
 *  7. безопасное имя файла в Content-Disposition;
 *  8. резервная копия и восстановление действующими командами media:backup / media:restore / media:verify:
 *     побайтовое сравнение PDF и реквизитов.
 * Часть Б — HTTP на `next dev`: доступ (401/403), загрузка и отказы, публичная выдача (404 для скрытого и
 * удалённого, ETag/304 только у опубликованного, замена под тем же адресом), конфликты версий и гонки по
 * HTTP, реквизиты (правка, очистка, повторное заполнение), страница /guests во всех состояниях.
 *
 * Падение — код 1. Обязательна при правке lib/db/documents.ts, lib/db/legalDetails*.ts, lib/documentFile.ts,
 * lib/documentUpload.ts, lib/guestsPage.ts, config/guests-page.config.ts, /documents, /api/admin/documents/**,
 * /api/admin/legal-details, app/(site)/guests, components/guests/**, components/admin/legal/**.
 */

// Рабочая папка нужна только основному процессу: процесс-исполнитель (--worker=…) получает пути аргументами и
// собственной папки не создаёт (иначе каждый исполнитель оставлял бы пустую папку во временной)
const IS_WORKER = process.argv.some((a) => a.startsWith("--worker="));
const WORK = IS_WORKER ? os.tmpdir() : fs.mkdtempSync(path.join(os.tmpdir(), "panorama-guests-"));
const DIST_DIR = path.join("tmp", "guests-check", "next");
const BIN = path.join(process.cwd(), "node_modules", ".bin");
const SCHEMA = fs.readFileSync(path.join(process.cwd(), "lib/db/schema.sql"), "utf-8");
const ADMIN = { email: "guests-check@example.com", password: randomBytes(12).toString("hex") };

const failures: string[] = [];
function check(name: string, ok: boolean, detail = ""): void {
  console.log(`  ${ok ? "✓" : "✗"} ${name}${ok || !detail ? "" : ` — ${detail}`}`);
  if (!ok) failures.push(detail ? `${name}: ${detail}` : name);
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const sha = (data: Buffer) => createHash("sha256").update(data).digest("hex");
const pdf = (label: string, pad = 0) => makeDemoPdf(label, { padBytes: pad });

function env(dbPath: string, extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  return {
    ...process.env,
    DATABASE_PATH: dbPath,
    MEDIA_DIR: path.join(path.dirname(dbPath), "media"),
    ADMIN_EMAIL: ADMIN.email,
    ADMIN_PASSWORD: ADMIN.password,
    SESSION_SECRET: randomBytes(32).toString("base64"),
    ADMIN_EMAIL_TO: "guests-check@example.com",
    MAIL_PREVIEW_DIR: path.join(WORK, "mail"),
    SMTP_HOST: "smtp.guests-check.invalid",
    SMTP_USER: "guests-check",
    SMTP_PASS: "guests-check",
    BOOKING_MODE: "pending",
    PANORAMA_CHECK_DIST_DIR: DIST_DIR,
    ...extra,
  };
}

/** Новая база со схемой (без инициализации сайта): для чистых модулей, принимающих соединение */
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

function readDb<T>(dbPath: string, read: (db: Database.Database) => T): T {
  const db = new Database(dbPath, { readonly: true, fileMustExist: true });
  try {
    return read(db);
  } finally {
    db.close();
  }
}

const fingerprint = (db: Database.Database) =>
  createHash("sha1")
    .update(
      JSON.stringify([
        db.prepare("SELECT id, title, bytes, sha256, is_published, sort_order, purpose, revision FROM documents ORDER BY id").raw().all(),
        db.prepare("SELECT * FROM legal_details").raw().all(),
        db.prepare("SELECT * FROM legal_details_version").raw().all(),
      ])
    )
    .digest("hex");

// ── Рабочие процессы для гонок ────────────────────────────────────────────────────────────────

/** Процесс-исполнитель: одно действие над базой, результат — одна строка JSON в stdout */
async function runWorker(task: string, dbPath: string, arg: Record<string, unknown>): Promise<void> {
  if (task === "open") {
    // Полная инициализация сайта, как при первом запросе: миграции, переходы, перенос реквизитов
    process.env.DATABASE_PATH = dbPath;
    const { db } = await import("@/lib/db");
    console.log(JSON.stringify({ ok: true, legal: (db.prepare("SELECT COUNT(*) FROM legal_details").pluck().get() as number) }));
    return;
  }
  const db = new Database(dbPath, { timeout: 30_000 });
  try {
    let result: unknown;
    if (task === "add") {
      const content = pdf(String(arg.title));
      result = createDocument(db, { title: String(arg.title), content, sha256: sha(content) });
    } else if (task === "purpose") {
      result = updateDocument(db, String(arg.id), Number(arg.revision), { purpose: "stay_rules" });
    } else if (task === "replace") {
      const content = pdf(String(arg.label));
      result = replaceDocumentFile(db, String(arg.id), Number(arg.revision), { content, sha256: sha(content) });
    } else if (task === "delete") {
      result = deleteDocument(db, String(arg.id), Number(arg.revision));
    }
    // Содержимое в вывод не нужно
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

function partPdfFormat(): void {
  console.log("\n1. Проверка PDF по содержимому:");
  const good = pdf("format");
  check("настоящий PDF проходит", checkPdfBytes(good).ok);
  const code = (data: Buffer) => {
    const result = checkPdfBytes(data);
    return result.ok ? "ok" : result.code;
  };
  check("текст с расширением .pdf — not_pdf", code(Buffer.from("Это просто текст, а не PDF".repeat(20))) === "not_pdf");
  check("PNG — not_pdf", code(Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(2000, 1)])) === "not_pdf");
  check("пустой файл — not_pdf", code(Buffer.alloc(0)) === "not_pdf");
  check("версия %PDF-3.0 — not_pdf", code(Buffer.from(good.toString("latin1").replace("%PDF-1.4", "%PDF-3.0"), "latin1")) === "not_pdf");
  check("заголовок не с первого байта — not_pdf", code(Buffer.concat([Buffer.from("\n\n"), good])) === "not_pdf");
  check("PDF, обрезанный вдвое, — truncated", code(good.subarray(0, Math.floor(good.length / 2))) === "truncated");
  check("PDF без %%EOF — truncated", code(Buffer.from(good.toString("latin1").replace("%%EOF", ""), "latin1")) === "truncated");
  check("startxref дальше конца файла — truncated", code(Buffer.from(good.toString("latin1").replace(/startxref\n\d+/, "startxref\n99999999"), "latin1")) === "truncated");
  check("хвост после %%EOF (до 1 КБ) допустим", code(Buffer.concat([good, Buffer.alloc(100, 0x20)])) === "ok");
}

function streamOf(
  parts: Uint8Array[],
  options: { delayMs?: number; stallAfter?: number; failAfter?: number } = {}
): { stream: ReadableStream<Uint8Array>; pulled: () => number } {
  let index = 0;
  const stream = new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (options.stallAfter !== undefined && index >= options.stallAfter) return new Promise<void>(() => undefined);
      if (options.failAfter !== undefined && index >= options.failAfter) return controller.error(new Error("источник упал"));
      if (options.delayMs) await sleep(options.delayMs);
      if (index >= parts.length) return controller.close();
      controller.enqueue(parts[index++]);
    },
  }, { highWaterMark: 0 });
  return { stream, pulled: () => index };
}

async function partReceive(): Promise<void> {
  console.log("\n2. Приём тела: размер по прочитанным байтам, сроки, отмена, слоты:");
  const good = pdf("receive", 3000);
  const signal = new AbortController().signal;
  const chunksOf = (data: Buffer, size = 700) => Array.from({ length: Math.ceil(data.length / size) }, (_, i) => new Uint8Array(data.subarray(i * size, (i + 1) * size)));
  const slotsFree = () => activeDocumentUploads() === 0;

  const ok = await receiveDocument({ body: streamOf(chunksOf(good)).stream, contentLength: String(good.length), signal });
  check("корректный PDF принят, байты совпали, слот свободен", ok.ok && ok.data.equals(good) && slotsFree());

  const noLength = await receiveDocument({ body: streamOf(chunksOf(good)).stream, contentLength: null, signal });
  check("без Content-Length (chunked) — принят", noLength.ok && slotsFree());

  const tooBigDeclared = streamOf(chunksOf(good));
  const declared = await receiveDocument({ body: tooBigDeclared.stream, contentLength: String(MAX_DOCUMENT_BYTES + 1), signal });
  check("заявленный размер больше предела — too_large, тело не читалось", !declared.ok && declared.error === "too_large" && tooBigDeclared.pulled() === 0 && slotsFree());

  const lying = streamOf(chunksOf(good));
  const lies = await receiveDocument({ body: lying.stream, contentLength: "100", signal });
  check("Content-Length меньше настоящего — length_mismatch, слот свободен", !lies.ok && lies.error === "length_mismatch" && slotsFree());

  const big = streamOf(chunksOf(Buffer.alloc(5000, 7), 500));
  const overflow = await receiveDocument({ body: big.stream, contentLength: null, signal }, { maxBytes: 1500 });
  check("без заголовка длины поток длиннее предела — too_large, чтение остановлено рано", !overflow.ok && overflow.error === "too_large" && big.pulled() <= 4 && slotsFree(), `прочитано кусков: ${big.pulled()}`);

  const lyingHeader = await receiveDocument({ body: streamOf(chunksOf(Buffer.alloc(5000, 7), 500)).stream, contentLength: "10", signal }, { maxBytes: 1500 });
  check("заголовок «10 байт», а тело больше предела — отказ по реальным байтам", !lyingHeader.ok && lyingHeader.error === "too_large" && slotsFree());

  const empty = await receiveDocument({ body: streamOf([]).stream, contentLength: null, signal });
  const zero = await receiveDocument({ body: streamOf([]).stream, contentLength: "0", signal });
  const badLength = await receiveDocument({ body: streamOf(chunksOf(good)).stream, contentLength: "abc", signal });
  check("пустое тело, длина 0, мусорная длина — empty / empty / bad_length", !empty.ok && empty.error === "empty" && !zero.ok && zero.error === "empty" && !badLength.ok && badLength.error === "bad_length" && slotsFree());

  const idle = await receiveDocument({ body: streamOf(chunksOf(good), { stallAfter: 1 }).stream, contentLength: null, signal }, { idleMs: 120, totalMs: 5000 });
  check("поток замолчал — upload_timeout по простою, слот свободен", !idle.ok && idle.error === "upload_timeout" && slotsFree());

  const total = await receiveDocument({ body: streamOf(chunksOf(good, 100), { delayMs: 40 }).stream, contentLength: null, signal }, { idleMs: 1000, totalMs: 150 });
  check("поток капает медленно — upload_timeout по общему сроку, слот свободен", !total.ok && total.error === "upload_timeout" && slotsFree());

  const controller = new AbortController();
  const aborting = receiveDocument({ body: streamOf(chunksOf(good), { stallAfter: 1 }).stream, contentLength: null, signal: controller.signal });
  await sleep(80);
  controller.abort();
  const aborted = await aborting;
  check("клиент ушёл посреди загрузки — client_aborted, слот свободен", !aborted.ok && aborted.error === "client_aborted" && slotsFree());

  const broken = await receiveDocument({ body: streamOf(chunksOf(good), { failAfter: 1 }).stream, contentLength: null, signal });
  check("источник упал с ошибкой — отказ, слот свободен", !broken.ok && slotsFree());

  const notPdf = await receiveDocument({ body: streamOf(chunksOf(Buffer.from("текст".repeat(500)))).stream, contentLength: null, signal });
  const cut = await receiveDocument({ body: streamOf(chunksOf(good.subarray(0, 1500))).stream, contentLength: null, signal });
  check("не PDF и обрезанный PDF — not_pdf / truncated, слот свободен", !notPdf.ok && notPdf.error === "not_pdf" && !cut.ok && cut.error === "truncated" && slotsFree());

  const a = new AbortController();
  const b = new AbortController();
  const first = receiveDocument({ body: streamOf(chunksOf(good), { stallAfter: 1 }).stream, contentLength: null, signal: a.signal });
  const second = receiveDocument({ body: streamOf(chunksOf(good), { stallAfter: 1 }).stream, contentLength: null, signal: b.signal });
  await sleep(50);
  const thirdStream = streamOf(chunksOf(good));
  const third = await receiveDocument({ body: thirdStream.stream, contentLength: null, signal });
  check("оба слота заняты — третья загрузка получает busy сразу, тело не читается", !third.ok && third.error === "busy" && thirdStream.pulled() === 0 && activeDocumentUploads() === 2);
  a.abort();
  b.abort();
  await Promise.all([first, second]);
  const after = await receiveDocument({ body: streamOf(chunksOf(good)).stream, contentLength: null, signal });
  check("после отмены обоих слоты свободны и новая загрузка проходит", slotsFree() && after.ok);
}

function partDocuments(): void {
  console.log("\n3. Запись документов (версии, лимит, назначение, порядок):");
  const db = openRaw("a-documents.db");
  const make = (title: string, limit?: number) => {
    const content = pdf(title);
    return createDocument(db, { title, content, sha256: sha(content) }, limit);
  };

  const sqls: string[] = [];
  const prepare = db.prepare.bind(db);
  db.prepare = ((source: string) => {
    sqls.push(source);
    return prepare(source);
  }) as typeof db.prepare;

  const created = make("Первый");
  if (!created.ok) throw new Error("не создался первый документ");
  const first = created.document;
  check("новый документ скрыт, версия 1, без назначения", !first.isPublished && first.revision === 1 && first.purpose === null && first.bytes > 0);
  const second = (make("Второй") as { ok: true; document: typeof first }).document;
  const third = (make("Третий") as { ok: true; document: typeof first }).document;
  check("порядок добавления сохранён", listDocuments(db).map((d) => d.title).join(",") === "Первый,Второй,Третий");

  const limited = make("Четвёртый", 3);
  check("лимит: четвёртый при пределе 3 — limit_reached, строки нет", !limited.ok && limited.error === "limit_reached" && listDocuments(db).length === 3);

  sqls.length = 0;
  const listed = listDocuments(db);
  listPublishedDocuments(db);
  getDocumentMeta(db, first.id);
  getPublishedDocumentByPurpose(db, "stay_rules");
  check(
    "списки и метаданные читают только метаданные: в запросах нет колонки content, в объектах — содержимого",
    sqls.length >= 4 && sqls.every((sql) => !/\bcontent\b/.test(sql)) && listed.every((d) => !("content" in d)),
    sqls.join(" | ")
  );
  db.prepare = prepare;

  const unchanged = updateDocument(db, first.id, 1, {});
  check("правка без изменений не меняет версию", unchanged.ok && unchanged.document.revision === 1);
  const renamed = updateDocument(db, first.id, 1, { title: "Условия бронирования" });
  check("переименование: версия 2", renamed.ok && renamed.document.title === "Условия бронирования" && renamed.document.revision === 2);
  const staleRename = updateDocument(db, first.id, 1, { title: "Старая вкладка" });
  check("правка по устаревшей версии — stale, название не изменилось", !staleRename.ok && staleRename.error === "stale" && getDocumentMeta(db, first.id)!.title === "Условия бронирования");
  const shown = updateDocument(db, first.id, 2, { isPublished: true });
  check("показ: версия 3, документ в публичном списке", shown.ok && shown.document.revision === 3 && listPublishedDocuments(db).length === 1);

  // Назначение: уникально среди всех, скрытых тоже
  const hiddenHolder = updateDocument(db, second.id, 1, { purpose: "stay_rules" });
  check("назначение скрытому документу — можно; публичной ссылки при этом нет", hiddenHolder.ok && getPublishedDocumentByPurpose(db, "stay_rules") === null);
  const before = fingerprint(db);
  const taken = updateDocument(db, third.id, 1, { purpose: "stay_rules" });
  check(
    "назначение уже у скрытого «Второй»: отказ purpose_taken с названием владельца, ничего не записано",
    !taken.ok && taken.error === "purpose_taken" && taken.holder.title === "Второй" && fingerprint(db) === before
  );
  let rawFailed = false;
  try {
    db.prepare("UPDATE documents SET purpose = 'stay_rules' WHERE id = ?").run(third.id);
  } catch {
    rawFailed = true;
  }
  check("и сама таблица не даёт второе назначение (уникальный индекс)", rawFailed);
  const moved = updateDocument(db, third.id, 1, { purpose: "stay_rules", transferPurpose: true });
  const holderAfter = getDocumentMeta(db, second.id)!;
  check(
    "явный перенос: назначение у «Третий», у «Второй» снято, его версия выросла",
    moved.ok && moved.movedFrom?.id === second.id && holderAfter.purpose === null && holderAfter.revision === 3 && getDocumentMeta(db, third.id)!.purpose === "stay_rules"
  );
  const staleHolder = updateDocument(db, second.id, 2, { title: "Из старой вкладки" });
  check("вкладка со старой версией бывшего владельца назначения получает stale", !staleHolder.ok && staleHolder.error === "stale");
  updateDocument(db, third.id, 2, { isPublished: true });
  check("опубликованный документ с назначением находится для ссылки «Полные правила»", getPublishedDocumentByPurpose(db, "stay_rules")?.id === third.id);
  const cleared = updateDocument(db, third.id, 3, { purpose: null });
  check("снятие назначения — без отказов", cleared.ok && getPublishedDocumentByPurpose(db, "stay_rules") === null);

  // Замена файла
  const oldContent = readDocumentFile(db, first.id, false)!.content;
  const fresh = pdf("Новая версия", 2000);
  const replaced = replaceDocumentFile(db, first.id, 3, { content: fresh, sha256: sha(fresh) });
  const afterReplace = getDocumentMeta(db, first.id)!;
  check(
    "замена: файл, размер, хэш и версия новые; id, название, показ и порядок прежние",
    replaced.ok && readDocumentFile(db, first.id, false)!.content.equals(fresh) && afterReplace.revision === 4 && afterReplace.bytes === fresh.length && afterReplace.title === "Условия бронирования" && afterReplace.isPublished && afterReplace.id === first.id
  );
  const staleContent = pdf("Из старой вкладки");
  const staleReplace = replaceDocumentFile(db, first.id, 3, { content: staleContent, sha256: sha(staleContent) });
  check("замена по устаревшей версии — stale, прежний файл цел", !staleReplace.ok && staleReplace.error === "stale" && readDocumentFile(db, first.id, false)!.content.equals(fresh));
  check("старая версия файла нигде не хранится", !readDocumentFile(db, first.id, false)!.content.equals(oldContent));
  const ghost = replaceDocumentFile(db, "0".repeat(24), 1, { content: fresh, sha256: sha(fresh) });
  check("замена несуществующего — not_found", !ghost.ok && ghost.error === "not_found");

  // Публичное чтение файла
  check("скрытый документ публичным чтением не отдаётся, админским — отдаётся", readDocumentFile(db, second.id, true) === null && readDocumentFile(db, second.id, false) !== null);

  // Порядок
  const ids = () => listDocuments(db).map((d) => d.id);
  const [a, b, c] = ids();
  const turnA = reorderDocuments(db, [a, b, c], [b, a, c]);
  const turnB = reorderDocuments(db, [a, b, c], [c, a, b]);
  check("две перестановки при одном составе: первая принята, вторая stale", turnA.ok && !turnB.ok && turnB.error === "stale" && ids().join() === [b, a, c].join());
  const badOrder = reorderDocuments(db, [b, a, c], [a, a, c]);
  const foreign = reorderDocuments(db, [b, a, c], [a, b, "f".repeat(24)]);
  check("не перестановка состава — invalid_order, порядок прежний", !badOrder.ok && badOrder.error === "invalid_order" && !foreign.ok && foreign.error === "invalid_order" && ids().join() === [b, a, c].join());
  const stalePlusSize = reorderDocuments(db, [b, a], [a, b]);
  check("устаревший состав (другая длина) — stale", !stalePlusSize.ok && stalePlusSize.error === "stale");

  // Удаление
  const staleDelete = deleteDocument(db, first.id, 1);
  check("удаление по устаревшей версии — stale, документ на месте", !staleDelete.ok && staleDelete.error === "stale" && getDocumentMeta(db, first.id) !== null);
  const deleted = deleteDocument(db, first.id, getDocumentMeta(db, first.id)!.revision);
  check("удаление по актуальной версии", deleted.ok && getDocumentMeta(db, first.id) === null);

  // Ограничения таблицы
  const raw = (sql: string, ...args: unknown[]) => {
    try {
      db.prepare(sql).run(...args);
      return true;
    } catch {
      return false;
    }
  };
  const good = pdf("raw");
  const insert = "INSERT INTO documents (id, title, content, bytes, sha256, sort_order) VALUES (?, ?, ?, ?, ?, 0)";
  check("таблица: название 121 символ — отказ", !raw(insert, "a".repeat(24), "я".repeat(121), good, good.length, sha(good)));
  check("таблица: пустой файл — отказ", !raw(insert, "b".repeat(24), "ок", Buffer.alloc(0), 0, sha(good)));
  check("таблица: id не 24 символа — отказ", !raw(insert, "short", "ок", good, good.length, sha(good)));
  check("таблица: название ровно 120 символов — можно", raw(insert, "c".repeat(24), "я".repeat(120), good, good.length, sha(good)));
  db.close();
}

async function partRaces(): Promise<void> {
  console.log("\n4. Гонки в разных процессах:");
  const dbPath = path.join(WORK, "a-races.db");
  const seed = openRaw("a-races.db");
  const ids: string[] = [];
  for (let i = 0; i < MAX_DOCUMENTS - 1; i++) {
    const content = pdf(`seed ${i}`);
    const created = createDocument(seed, { title: `Документ ${i}`, content, sha256: sha(content) });
    if (created.ok) ids.push(created.document.id);
  }
  check(`заведено ${MAX_DOCUMENTS - 1} документов`, listDocuments(seed).length === MAX_DOCUMENTS - 1);

  const adds = await Promise.all([1, 2, 3, 4].map((n) => worker("add", dbPath, { title: `Гонка ${n}` })));
  const wins = adds.filter((r) => r.ok === true).length;
  const refused = adds.filter((r) => r.ok === false && r.error === "limit_reached").length;
  check("четыре процесса добавляют 20-й документ разом: принят ровно один, остальные limit_reached", wins === 1 && refused === 3 && listDocuments(seed).length === MAX_DOCUMENTS, JSON.stringify(adds));

  const [x, y] = [ids[0], ids[1]];
  const claims = await Promise.all([worker("purpose", dbPath, { id: x, revision: 1 }), worker("purpose", dbPath, { id: y, revision: 1 })]);
  const holders = listDocuments(seed).filter((d) => d.purpose === "stay_rules").length;
  check(
    "два процесса занимают назначение разом: один принят, другой purpose_taken, в таблице одно назначение, без аварий",
    claims.filter((r) => r.ok === true).length === 1 && claims.filter((r) => r.error === "purpose_taken").length === 1 && holders === 1 && claims.every((r) => !r.crashed),
    JSON.stringify(claims)
  );

  const target = ids[2];
  const base = getDocumentMeta(seed, target)!.revision;
  const twice = await Promise.all([worker("replace", dbPath, { id: target, revision: base, label: "A" }), worker("replace", dbPath, { id: target, revision: base, label: "B" })]);
  const content = readDocumentFile(seed, target, false)!;
  check(
    "две замены с одной версией: одна принята, вторая stale; в базе файл ровно одной из них",
    twice.filter((r) => r.ok === true).length === 1 && twice.filter((r) => r.error === "stale").length === 1 && getDocumentMeta(seed, target)!.revision === base + 1 && content.sha256 === sha(content.content),
    JSON.stringify(twice)
  );

  const victim = ids[3];
  const rev = getDocumentMeta(seed, victim)!.revision;
  const mixed = await Promise.all([worker("replace", dbPath, { id: victim, revision: rev, label: "C" }), worker("delete", dbPath, { id: victim, revision: rev })]);
  const gone = getDocumentMeta(seed, victim) === null;
  const replacedOk = mixed[0].ok === true;
  const deletedOk = mixed[1].ok === true;
  check(
    "замена против удаления с одной версией: сработала ровно одна; состояние согласовано (нет полузаписи)",
    replacedOk !== deletedOk && (deletedOk ? gone : !gone && getDocumentMeta(seed, victim)!.revision === rev + 1),
    JSON.stringify(mixed)
  );
  seed.close();

  // Восемь открытий одной новой базы разом: перенос реквизитов один раз
  const fresh = path.join(WORK, "a-open", "data", "hotel.db");
  fs.mkdirSync(path.dirname(fresh), { recursive: true });
  const opens = await Promise.all(Array.from({ length: 8 }, () => worker("open", fresh)));
  const state = readDb(fresh, (db) => ({
    rows: db.prepare("SELECT COUNT(*) FROM legal_details").pluck().get() as number,
    markers: db.prepare("SELECT COUNT(*) FROM legacy_handoff WHERE key = 'legal_details'").pluck().get() as number,
    version: db.prepare("SELECT revision FROM legal_details_version").pluck().get() as number,
  }));
  check(
    "восемь процессов открывают новую базу разом: все без ошибок, реквизиты и метка в единственном числе, версия 1",
    opens.every((r) => r.exit === 0 && r.ok === true) && state.rows === 1 && state.markers === 1 && state.version === 1,
    JSON.stringify({ state, opens: opens.map((o) => o.exit) })
  );
}

const COMPANY: LegalDetails = {
  form: "company",
  formShort: "АО",
  formLabel: "Акционерное общество",
  name: "«Тест-Отель»",
  inn: "1234567890",
  kpp: "123456789",
  ogrn: "1234567890123",
  legalAddress: "Город, ул. Юридическая, 1",
  registry: { number: "R-1", href: "https://example.com/registry/1" },
  category: "Четыре звезды",
};
const ENTREPRENEUR: LegalDetails = {
  form: "entrepreneur",
  formShort: "ИП",
  formLabel: "Индивидуальный предприниматель",
  name: "Иванов Иван Иванович",
  inn: "123456789012",
  ogrnip: "123456789012345",
  legalAddress: "Город, ул. ИП, 2",
  registry: { number: "R-2", href: "https://example.com/registry/2" },
  category: "Без звёзд",
};
/** Банковские реквизиты с ведущими нулями: число съело бы нули, строка — нет */
const BANK = { account: "00000000000000000001", bankName: "Банк «Тест»", bik: "000000001", corrAccount: "00000000000000000002" } as const;
const COMPANY_BANK: LegalDetails = { ...COMPANY, ...BANK };
const CONTACTS: HotelContacts = {
  phone: "+7 900 000-00-00",
  email: "hotel@example.com",
  telegram: "hotel_tg",
  whatsapp: "+79000000000",
  address: { postalCode: "", city: "", street: "ул. Тестовая, 1", district: "" },
  coordinates: null,
  yandexPlaceUrl: null,
};
const BARE: LegalDetails = { form: "company", formShort: "ООО", formLabel: "Общество с ограниченной ответственностью", name: "«Голая»", inn: "1234567890", kpp: "", ogrn: "" };

function partLegal(): void {
  console.log("\n5. Реквизиты: перенос, очистка, повторное заполнение, версии, проверка полей:");
  const lossless = (seed: LegalDetails, name: string) => {
    const db = openRaw(`a-legal-${name}.db`);
    handoffLegalDetails(db, seed);
    const stored = readLegalDetails(db);
    const marker = db.prepare("SELECT COUNT(*) FROM legacy_handoff WHERE key = 'legal_details'").pluck().get();
    check(`перенос без потерь: ${name}`, JSON.stringify(stored) === JSON.stringify(normalizeLegal(seed)) && marker === 1 && readLegalVersion(db) === 1, JSON.stringify(stored));
    db.close();
  };
  lossless(COMPANY, "организация со всеми полями");
  lossless(ENTREPRENEUR, "ИП со всеми полями");
  lossless(BARE, "организация только с обязательными полями");
  lossless(COMPANY_BANK, "организация с банковскими реквизитами (ведущие нули)");
  lossless({ ...ENTREPRENEUR, ...BANK }, "ИП с банковскими реквизитами");
  lossless(siteConfig.legal!, "реквизиты из конфига этого отеля");

  const db = openRaw("a-legal-flow.db");
  handoffLegalDetails(db, COMPANY);
  handoffLegalDetails(db, ENTREPRENEUR);
  check("повторный перенос ничего не переписывает (метка)", readLegalDetails(db)!.name === COMPANY.name);

  const version = readLegalVersion(db);
  const staleTab = version; // вкладка, открытая до очистки
  const cleared = clearLegalDetails(db, version);
  check("очистка: строки нет, версия выросла", cleared.ok && readLegalDetails(db) === null && readLegalVersion(db) === version + 1);
  handoffLegalDetails(db, COMPANY);
  check("метка остаётся: после очистки и повторного открытия конфиг реквизиты НЕ возвращает", readLegalDetails(db) === null && db.prepare("SELECT COUNT(*) FROM legacy_handoff WHERE key = 'legal_details'").pluck().get() === 1);
  const staleClear = clearLegalDetails(db, readLegalVersion(db));
  check("очистка уже очищенного — stale, а не молчаливый успех", !staleClear.ok);
  const refill = saveLegalDetails(db, ENTREPRENEUR, readLegalVersion(db));
  check("повторное заполнение после очистки работает, версия растёт дальше", refill.ok && readLegalDetails(db)!.name === ENTREPRENEUR.name && readLegalVersion(db) === version + 2);
  const aba = saveLegalDetails(db, COMPANY, staleTab);
  check("форма, открытая до очистки, не затирает заново заведённое (версия не повторяется)", !aba.ok && aba.error === "stale" && readLegalDetails(db)!.name === ENTREPRENEUR.name);
  db.close();

  const adopt = openRaw("a-legal-adopt.db");
  adopt.prepare("INSERT INTO legal_details (id, form, form_short, form_label, name, inn) VALUES (1, 'company', 'ООО', 'Общество', 'Чужие', '1111111111')").run();
  handoffLegalDetails(adopt, COMPANY);
  check("строка без метки не переписывается конфигом, метка ставится", readLegalDetails(adopt)!.name === "Чужие" && adopt.prepare("SELECT COUNT(*) FROM legacy_handoff WHERE key = 'legal_details'").pluck().get() === 1);
  adopt.close();

  const none = openRaw("a-legal-none.db");
  handoffLegalDetails(none, null);
  check("в конфиге реквизитов нет: строки нет, метка есть, контакты отеля и демо-значения не подставляются", readLegalDetails(none) === null && none.prepare("SELECT COUNT(*) FROM legacy_handoff WHERE key = 'legal_details'").pluck().get() === 1 && none.prepare("SELECT COUNT(*) FROM hotel_contacts").pluck().get() === 0);
  none.close();

  const broken = openRaw("a-legal-broken.db");
  let refusal: unknown = null;
  try {
    handoffLegalDetails(broken, { ...COMPANY, name: " " });
  } catch (error) {
    refusal = error;
  }
  check(
    "конфиг без наименования: отказ с причинами, ни строки, ни метки",
    refusal instanceof LegalDetailsHandoffRefusal && readLegalDetails(broken) === null && broken.prepare("SELECT COUNT(*) FROM legacy_handoff WHERE key = 'legal_details'").pluck().get() === 0
  );
  broken.close();

  // Проверка полей формы
  const form = (patch: Partial<LegalFormValues> = {}): LegalFormValues => ({
    form: "company", formShort: "ООО", formLabel: "Общество", name: "«Тест»", inn: "1234567890", kpp: "", ogrn: "", ogrnip: "", legalAddress: "", registryNumber: "", registryHref: "", category: "", account: "", bankName: "", bik: "", corrAccount: "", ...patch,
  });
  const errors = (patch: Partial<LegalFormValues>) => {
    const r = checkLegalDetails(form(patch));
    return r.ok ? [] : Object.keys(r.errors);
  };
  check("проверка: минимальная организация проходит", checkLegalDetails(form()).ok);
  check("проверка: пробелы и дефисы в номерах убираются", (() => { const r = checkLegalDetails(form({ inn: "12345 67890", kpp: "123-456-789" })); return r.ok && r.value.inn === "1234567890" && r.value.form === "company" && r.value.kpp === "123456789"; })());
  check("проверка: ИНН организации — 10 цифр, ИП — 12", errors({ inn: "123" }).includes("inn") && errors({ form: "entrepreneur", inn: "1234567890" }).includes("inn") && errors({ form: "entrepreneur", inn: "123456789012" }).length === 0);
  check("проверка: буквы в ИНН, пустые наименование и ИНН", errors({ inn: "12345abcde" }).includes("inn") && errors({ name: " " }).includes("name") && errors({ inn: "" }).includes("inn"));
  check("проверка: КПП 9, ОГРН 13, ОГРНИП 15 цифр; необязательные пустыми допустимы", errors({ kpp: "1" }).includes("kpp") && errors({ ogrn: "1" }).includes("ogrn") && errors({ form: "entrepreneur", inn: "123456789012", ogrnip: "1" }).includes("ogrnip"));
  check("проверка: поля другой формы отбрасываются (КПП у ИП)", (() => { const r = checkLegalDetails(form({ form: "entrepreneur", inn: "123456789012", kpp: "bad", ogrn: "bad" })); return r.ok && r.value.form === "entrepreneur"; })());
  check("проверка: ИП получает фиксированную форму", (() => { const r = checkLegalDetails(form({ form: "entrepreneur", inn: "123456789012", formShort: "Х", formLabel: "Х" })); return r.ok && r.value.formShort === "ИП" && r.value.formLabel === "Индивидуальный предприниматель"; })());
  check("проверка: ссылка реестра — только http(s) и только с номером записи", errors({ registryNumber: "1", registryHref: "javascript:alert(1)" }).includes("registryHref") && errors({ registryHref: "https://example.com" }).includes("registryHref") && errors({ registryNumber: "1", registryHref: "example.com/x" }).length === 0);
  check("проверка: слишком длинные значения отклоняются", errors({ name: "я".repeat(201) }).includes("name") && errors({ legalAddress: "я".repeat(301) }).includes("legalAddress"));

  const okBank = checkLegalDetails(form({ account: "0000 0000-0000-0000 0001", bankName: "  Банк   «Тест»  ", bik: "000000001", corrAccount: "00000000000000000002" }));
  check(
    "банк: счета и БИК — строки, ведущие нули и порядок цифр сохранены, пробелы и дефисы убраны, название банка приведено",
    okBank.ok && okBank.value.account === "00000000000000000001" && okBank.value.bik === "000000001" && okBank.value.corrAccount === "00000000000000000002" && okBank.value.bankName === "Банк «Тест»",
    JSON.stringify(okBank)
  );
  check("банк: пустые поля допустимы и не попадают в реквизиты", (() => { const r = checkLegalDetails(form()); return r.ok && !("account" in r.value) && !("bankName" in r.value) && !("bik" in r.value) && !("corrAccount" in r.value); })());
  check("банк: счёт — 20 цифр, корр. счёт — 20, БИК — 9; буквы отклоняются", errors({ account: "1".repeat(19) }).includes("account") && errors({ account: "1".repeat(21) }).includes("account") && errors({ corrAccount: "12" }).includes("corrAccount") && errors({ bik: "12345678" }).includes("bik") && errors({ bik: "04452500a" }).includes("bik") && errors({ account: "1".repeat(20), bik: "1".repeat(9), corrAccount: "1".repeat(20) }).length === 0);
  check("банк: слишком длинное название банка отклоняется; поля работают и у ИП", errors({ bankName: "я".repeat(151) }).includes("bankName") && (() => { const r = checkLegalDetails(form({ form: "entrepreneur", inn: "123456789012", account: "1".repeat(20) })); return r.ok && r.value.form === "entrepreneur" && r.value.account === "1".repeat(20); })());

  // Показ
  const bare = legalFooterLine(BARE);
  check("строка подвала без ОГРН не содержит пустой «ОГРН »", !/ОГРН\s*(·|$)/.test(bare) && bare.includes("ИНН 1234567890"), bare);
  const bankRows = legalRequisiteRows(COMPANY_BANK);
  check(
    "порядок строк на /guests: Организация, ИНН, КПП, ОГРН, Юридический адрес, Расчётный счёт, Банк, БИК, Корреспондентский счёт",
    bankRows.map((r) => r.label).join() === "Организация,ИНН,КПП,ОГРН,Юридический адрес,Расчётный счёт,Банк,БИК,Корреспондентский счёт",
    bankRows.map((r) => r.label).join()
  );
  check("значения банковских строк — с ведущими нулями, как введены", bankRows.find((r) => r.label === "Расчётный счёт")?.value === BANK.account && bankRows.find((r) => r.label === "БИК")?.value === BANK.bik);
  check("в подвале банковских реквизитов нет (строка прежняя)", legalFooterLine(COMPANY_BANK) === legalFooterLine(COMPANY) && !legalFooterLine(COMPANY_BANK).includes(BANK.account));
  const rows = legalRequisiteRows(BARE);
  check("реквизиты на странице: пустые строки (КПП, ОГРН, адрес) не выводятся, адрес отеля не подставляется", rows.every((r) => r.value.trim() !== "") && !rows.some((r) => r.label === "Юридический адрес"));
  check("с юридическим адресом строка есть и называется «Юридический адрес»", legalRequisiteRows(COMPANY).some((r) => r.label === "Юридический адрес" && r.value === COMPANY.legalAddress));
}

function partPage(): void {
  console.log("\n6. Разбор страницы: пустые секции и якоря, факты из stayPolicy, без демо-меток, контакты:");
  const facts = { checkIn: "с @ЗАЕЗД@", checkOut: "до @ВЫЕЗД@", extraBed: "@КРОВАТЬ@" };
  const empty = { facts, legal: null, documents: [], rulesDocument: null, contacts: CONTACTS, contactsPageAvailable: false };
  const none = resolveGuestsPage(guestsPageConfig, empty);
  const kinds = none.sections.map((s) => s.id);
  check("без реквизитов и документов секции «Реквизиты» и «Документы» и их якоря скрыты", !kinds.includes("requisites") && !kinds.includes("documents") && !none.anchors.some((a) => /Реквизиты|Документы/.test(a.label)), kinds.join());
  check("якоря — только на показанные секции и в порядке секций", none.anchors.map((a) => a.label).join() === "Бронирование,Заселение,Правила,Вопросы и ответы", none.anchors.map((a) => a.label).join());
  check("каждый якорь ведёт на существующую секцию", none.anchors.every((a) => none.sections.some((s) => s.domId === a.id)));

  const text = JSON.stringify(none.sections);
  check("заезд, выезд и доп. место берутся из фактов проживания, а не из текста страницы", text.includes("@ЗАЕЗД@") && text.includes("@ВЫЕЗД@") && text.includes("@КРОВАТЬ@"));
  const configSource = fs.readFileSync(path.join(process.cwd(), "config/guests-page.config.ts"), "utf-8");
  check("в config/guests-page.config.ts нет литералов времени заезда и выезда (есть только время тишины из утверждённых правил)", !/\b\d{1,2}[:.]\d{2}\b/.test(configSource.replace(/\/\*[\s\S]*?\*\//g, "").replace("Соблюдайте тишину с 23:00 до 08:00.", "")));
  check("значения stayPolicy сайта и разбор совпадают", (() => { const real = resolveGuestsPage(guestsPageConfig, { ...empty, facts: siteConfig.stayPolicy }); return JSON.stringify(real).includes(`Заезд ${siteConfig.stayPolicy.checkIn}`); })());

  const codeOnly = configSource.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
  const everything = JSON.stringify(none) + codeOnly;
  check("публичных пометок и заглушек нет: ни «Пример», ни «Демонстрационный», ни «Здесь отель», ни флагов demo", !/Пример|пример|Демонстрацион|Здесь отель|demo|Demo/.test(everything.replace(/guests-demo/g, "")));
  const accordionIn = (cfg: GuestsPageConfig) => cfg.sections.flatMap((sec) => (sec.kind === "accordion" ? sec.items : []));
  const shownItems = none.sections.flatMap((sec) => (sec.kind === "accordion" ? sec.items : []));
  const withText = accordionIn(guestsPageConfig).filter((item) => item.answer.length > 0);
  check("каждый пункт конфига с текстом выводится (никаких фильтров, выключающих утверждённый контент); пункты без текста — нет", shownItems.length === withText.length && withText.every((item) => shownItems.some((shown) => shown.id === item.id)) && shownItems.length > 0, `${shownItems.length}/${withText.length}`);
  const factsSection = none.sections.find((sec) => sec.kind === "facts");
  const stayCard = factsSection?.kind === "facts" ? factsSection.items.find((i) => i.id === "stay") : undefined;
  const realStay = resolveGuestsPage(guestsPageConfig, { ...empty, facts: siteConfig.stayPolicy }).sections.find((sec) => sec.kind === "facts");
  const realCard = realStay?.kind === "facts" ? realStay.items.find((i) => i.id === "stay") : undefined;
  check("«Заезд и выезд»: одна строка «Заезд с 14:00 · Выезд до 12:00» из stayPolicy", stayCard?.lines.length === 1 && realCard?.lines.length === 1 && realCard.lines[0] === "Заезд с 14:00 · Выезд до 12:00" && siteConfig.stayPolicy.checkIn === "с 14:00" && siteConfig.stayPolicy.checkOut === "до 12:00", realCard?.lines.join("|"));
  const factCards = realStay?.kind === "facts" ? realStay.items.map((i) => `${i.title}|${i.lines.join("/")}`) : [];
  check(
    "четыре верхние карточки: точные тексты и порядок",
    factCards.join(" ;; ") === "Заезд и выезд|Заезд с 14:00 · Выезд до 12:00 ;; Бронирование и оплата|Подтверждаем бронирование после проверки доступности ;; Дети|Размещение с детьми доступно ;; Домашние животные|По предварительному согласованию",
    factCards.join(" ;; ")
  );
  const ids = (id: string) => (none.sections.find((sec) => sec.id === id && sec.kind === "accordion") as { items: { id: string; title: string }[] } | undefined)?.items ?? [];
  check(
    "«Бронирование и оплата»: шесть пунктов в порядке (возврат и незаезд отдельно не выводятся)",
    ids("booking").map((i) => i.title).join(" | ") === "Как забронировать номер | Подтверждение бронирования | Способы оплаты | Предоплата | Изменение дат | Отмена бронирования и возврат средств",
    ids("booking").map((i) => i.title).join(" | ")
  );
  check(
    "«Заселение и проживание»: шесть пунктов в порядке (курения и тишины здесь нет — они в правилах)",
    ids("stay").map((i) => i.title).join(" | ") === "Время заезда и выезда | Ранний заезд и поздний выезд | Документы при заселении | Размещение детей | Дополнительные места | Размещение с животными",
    ids("stay").map((i) => i.title).join(" | ")
  );
  check("«Частые вопросы»: восемь вопросов, багаж — один (без дубля)", ids("faq").length === 8 && ids("faq").filter((i) => /багаж/i.test(i.title)).length === 1, ids("faq").map((i) => i.title).join(" | "));
  const luggage = (none.sections.find((sec) => sec.id === "faq" && sec.kind === "accordion") as { items: { id: string; title: string; paragraphs: string[] }[] }).items.find((i) => i.id === "luggage");
  check("вопрос про багаж и ответ — дословно", luggage?.title === "Можно ли оставить багаж до заселения или после выезда?" && luggage.paragraphs.join("") === "Да, багаж можно оставить в отеле до заселения или после выезда. Уточните возможность хранения у администратора.");
  const rulesNone = none.sections.find((sec) => sec.kind === "rules");
  check(
    "«Правила проживания»: ровно четыре правила дословно; без документа кнопки нет, а правила остаются",
    rulesNone?.kind === "rules" && rulesNone.points.map((p) => p.text).join(" | ") === "Соблюдайте тишину с 23:00 до 08:00. | Курение в номерах и общих зонах запрещено. | Бережно относитесь к имуществу отеля. | Посещение гостей регулируется правилами проживания." && rulesNone.fullRules === null && none.anchors.some((a) => a.label === "Правила")
  );
  check("парковка: слова «бесплатн…» в ответе нет, пока данные сайта этого не подтверждают", !/бесплатн/i.test(JSON.stringify(shownItems.find((i) => i.id === "parking") ?? {})));

  // Контакты в FAQ — из глобальных контактов; ссылка на /contacts — только при существующей странице
  const other = shownItems.find((item) => item.id === "other");
  check(
    "FAQ «другой вопрос»: телефон и мессенджеры (Telegram, WhatsApp) из глобальных контактов, VK не подставляется",
    other?.contacts?.phone.label === CONTACTS.phone && other.contacts.phone.href.startsWith("tel:") && other.contacts.channels.map((c) => c.label).join() === "Telegram,WhatsApp" && other.contacts.channels.every((c) => c.href.startsWith("https://")),
    JSON.stringify(other?.contacts)
  );
  check("ссылка «Перейти в контакты» без страницы /contacts не выводится", other?.link === null);
  const withContactsPage = resolveGuestsPage(guestsPageConfig, { ...empty, contactsPageAvailable: true }).sections.flatMap((sec) => (sec.kind === "accordion" ? sec.items : [])).find((i) => i.id === "other");
  check("страница /contacts доступна — ссылка «Перейти в контакты» ведёт на /contacts", withContactsPage?.link?.label === "Перейти в контакты" && withContactsPage.link.href === "/contacts");
  const noMessengers = resolveGuestsPage(guestsPageConfig, { ...empty, contacts: { ...CONTACTS, telegram: null, whatsapp: null } }).sections.flatMap((sec) => (sec.kind === "accordion" ? sec.items : [])).find((i) => i.id === "other");
  check("нет мессенджеров — остаётся телефон, пустых ссылок нет", noMessengers?.contacts?.channels.length === 0 && Boolean(noMessengers.contacts.phone.href));
  const pageFlags = (Object.keys(SECTION_HAS_PAGE) as SiteSectionKey[]).map((key) => {
    const route = siteConfig.sections.find((sec) => sec.key === key)?.path ?? "";
    const exists = fs.existsSync(path.join(process.cwd(), "app", "(site)", route, "page.tsx"));
    return { key, exists, flag: SECTION_HAS_PAGE[key] };
  });
  check("флаги lib/sitePages.ts совпадают с наличием файлов страниц разделов (забытый флаг не даст ссылку в 404)", pageFlags.every((f) => f.exists === f.flag), JSON.stringify(pageFlags.filter((f) => f.exists !== f.flag)));

  const doc = { id: "a".repeat(24), title: "Правила", bytes: 2048, href: `/documents/${"a".repeat(24)}.pdf` };
  const rules = resolveGuestsPage(guestsPageConfig, { ...empty, rulesDocument: doc, documents: [doc] });
  const rulesSection = rules.sections.find((s) => s.kind === "rules");
  check("с документом «Правила»: те же четыре правила и кнопка на его адрес; у документов появляется якорь", rulesSection?.kind === "rules" && rulesSection.points.length === 4 && rulesSection.fullRules?.href === doc.href && rulesSection.fullRules.label === "Полные правила проживания" && rules.anchors.some((a) => a.label === "Документы") && rules.anchors.some((a) => a.label === "Правила"));
  const noLink = none.sections.find((s) => s.kind === "rules");
  check("нет документа — кнопки «Полные правила» нет", noLink?.kind === "rules" && noLink.fullRules === null);

  const withLegal = resolveGuestsPage(guestsPageConfig, { ...empty, legal: COMPANY });
  const req = withLegal.sections.find((s) => s.kind === "requisites");
  check("реквизиты есть: секция и якорь; общий блок с /contacts — тот же вид, тот же текст копирования, те же заполненные строки", req?.kind === "requisites" && JSON.stringify(req.view) === JSON.stringify(buildRequisitesView(COMPANY)) && req.view.copyText.split("\n").filter(Boolean).sort().join("|") === legalRequisiteRows(COMPANY).map((r) => `${r.label}: ${r.value}`).sort().join("|") && withLegal.anchors.some((a) => a.label === "Реквизиты"));
  const groupsOf = (legal: LegalDetails) => legalRequisiteGroups(legal).map((g) => `${g.heading}: ${g.rows.map((r) => r.label).join(",")}`);
  check("реквизиты — две группы: «Юридическая информация» и «Банковские реквизиты», порядок полей", groupsOf(COMPANY_BANK).join(" ;; ") === "Юридическая информация: Организация,ИНН,КПП,ОГРН,Юридический адрес ;; Банковские реквизиты: Расчётный счёт,Банк,БИК,Корреспондентский счёт", groupsOf(COMPANY_BANK).join(" ;; "));
  check("без банковских полей — только «Юридическая информация», пустой группы нет", groupsOf(COMPANY).length === 1 && groupsOf(COMPANY)[0].startsWith("Юридическая информация") && !groupsOf(COMPANY).join().includes("Банковские"));
  check("только банковские поля у «голой» организации — обе группы, группа без полей не выводится вовсе", groupsOf({ ...BARE, account: BANK.account }).join(" ;; ") === "Юридическая информация: Организация,ИНН ;; Банковские реквизиты: Расчётный счёт");
  check("ИП: ОГРНИП вместо ОГРН в первой группе, банковские поля работают", groupsOf({ ...ENTREPRENEUR, ...BANK })[0].includes("ОГРНИП") && groupsOf({ ...ENTREPRENEUR, ...BANK })[1].startsWith("Банковские реквизиты"));

  const custom: GuestsPageConfig = {
    ...guestsPageConfig,
    sections: [
      { kind: "accordion", id: "x", title: "X", anchor: "Икс", items: [{ id: "e", icon: "clock", title: "Пустой", answer: ["  ", () => ""] }] },
      { kind: "accordion", id: "y", title: "Y", anchor: "Игрек", items: [{ id: "f", icon: "clock", title: "Полный", answer: ["Текст"] }] },
    ],
  };
  const customResolved = resolveGuestsPage(custom, empty);
  check("пункт без текста не выводится, секция из пустых пунктов и её якорь — тоже", customResolved.sections.map((s) => s.id).join() === "y" && customResolved.anchors.map((a) => a.label).join() === "Игрек");
}

// ── Презентационный набор ─────────────────────────────────────────────────────────────────────

const FORBIDDEN_PRESENTATION = /DEMO|ДЕМО|Демонстрационн|Пример|не документ отеля|заглушк|lorem/i;
const sha256 = (data: Buffer | string) => createHash("sha256").update(data).digest("hex");

/** Контрольная цифра ИНН (10 цифр) и ОГРН (13 цифр) по алгоритмам ФНС */
const innOk = (v: string) => v.length === 10 && Number(v[9]) === ([2, 4, 10, 3, 5, 9, 4, 6, 8].reduce((n, w, i) => n + w * Number(v[i]), 0) % 11) % 10;
const ogrnOk = (v: string) => v.length === 13 && Number(v[12]) === Number(BigInt(v.slice(0, 12)) % BigInt(11)) % 10;
/** Ключ счёта по БИК (ЦБ): сумма цифр на веса 7-1-3 по последним трём цифрам БИК и 20 цифрам счёта кратна 10 */
const accountOk = (prefix: string, account: string) => account.length === 20 && [...(prefix + account)].reduce((n, c, i) => n + ((Number(c) * [7, 1, 3][i % 3]) % 10), 0) % 10 === 0;

function partPresentation(): void {
  console.log("\n6а. Презентационный набор: PDF открываются и согласованы с реквизитами; не seed, данные владельца не затираются:");
  const l = PRESENTATION_LEGAL;
  if (l.form !== "company") throw new Error("ожидается организация");
  const tools = spawnSync("pdftotext", ["-v"], { encoding: "utf-8" }).error === undefined;
  if (!tools) console.log("  (pdftotext не найден: текст сверяется по манифесту, отрисовка не проверяется)");
  const manifest = JSON.parse(fs.readFileSync(path.join(PRESENTATION_PDF_DIR, "manifest.json"), "utf-8")) as { documents: { file: string; title: string; htmlSha256: string; pdfSha256: string; bytes: number; text: string }[] };

  check("набор — ровно четыре документа в нужном порядке с точными названиями", PRESENTATION_DOCUMENTS.map((d) => d.title).join(" | ") === "Правила проживания | Условия бронирования, оплаты и отмены | Политика конфиденциальности | Согласие на обработку персональных данных");
  for (const doc of PRESENTATION_DOCUMENTS) {
    const file = path.join(PRESENTATION_PDF_DIR, doc.file);
    const data = fs.readFileSync(file);
    const entry = manifest.documents.find((m) => m.file === doc.file);
    check(`${doc.file}: файл совпадает с манифестом, размер фактический, формат PDF проходит проверку`, Boolean(entry) && entry!.pdfSha256 === sha256(data) && entry!.bytes === data.length && checkPdfBytes(data).ok && data.length > 10_000);
    check(`${doc.file}: собран из актуальных данных (хэш исходного HTML совпадает — реквизиты, условия и stayPolicy не разошлись с PDF)`, entry?.htmlSha256 === sha256(buildDocumentHtml(doc)), "пересоберите: npm run presentation:build-pdfs");
    const live = tools ? spawnSync("pdftotext", ["-enc", "UTF-8", file, "-"], { encoding: "utf-8" }) : null;
    const text = (live && live.status === 0 ? live.stdout : entry?.text ?? "").replace(/\s+/g, " ");
    const needles = [doc.title, `ИНН ${l.inn}`, `ОГРН ${l.ogrn}`, `КПП ${l.kpp}`, "Махачкала", "ООО «Панорама»"];
    check(`${doc.file}: открывается и содержит название, ИНН, КПП, ОГРН, адрес и организацию`, needles.every((n) => text.includes(n.replace(/\s+/g, " "))), needles.filter((n) => !text.includes(n)).join(" | "));
    check(`${doc.file}: нет DEMO, ДЕМО, «Пример», «не документ отеля», заглушек и нулевых реквизитов`, !FORBIDDEN_PRESENTATION.test(text) && !/(?<!\d)0{9,}(?!\d)/.test(text));
    if (tools) {
      const out = path.join(WORK, `render-${doc.file}`);
      const render = spawnSync("pdftoppm", ["-r", "20", "-png", "-f", "1", "-l", "1", file, out], { encoding: "utf-8" });
      check(`${doc.file}: страница отрисовывается (pdftoppm)`, render.status === 0 && fs.readdirSync(WORK).some((n) => n.startsWith(`render-${doc.file}`)), render.stderr);
    }
  }
  const rules = manifest.documents.find((m) => m.file === "pravila-prozhivaniya.pdf")?.text.replace(/\s+/g, " ") ?? "";
  const rulesLive = tools ? spawnSync("pdftotext", ["-enc", "UTF-8", path.join(PRESENTATION_PDF_DIR, "pravila-prozhivaniya.pdf"), "-"], { encoding: "utf-8" }).stdout.replace(/\s+/g, " ") : rules;
  check("«Правила проживания» в PDF: заезд и выезд из stayPolicy, четыре правила дословно, дополнительное место из stayPolicy", rulesLive.includes(`Заезд ${siteConfig.stayPolicy.checkIn}, выезд ${siteConfig.stayPolicy.checkOut}`) && ["Соблюдайте тишину с 23:00 до 08:00.", "Курение в номерах и общих зонах запрещено.", "Бережно относитесь к имуществу отеля.", "Посещение гостей регулируется правилами проживания."].every((r) => rulesLive.includes(r)) && rulesLive.includes(`Дополнительное место — ${siteConfig.stayPolicy.extraBed}`));

  // Комплект реквизитов согласован и вымышлен
  const address = hotelContactsSeed.location.address;
  check("реквизиты: нулей нет, ИНН и ОГРН с верными контрольными цифрами, код региона «00» (такого субъекта нет — совпадение с реальной организацией исключено)", !/^0+$/.test(l.inn) && !/^0+$/.test(l.ogrn) && innOk(l.inn) && ogrnOk(l.ogrn) && l.inn.startsWith("00") && l.ogrn.slice(3, 5) === "00", `${l.inn} ${l.ogrn}`);
  check("банковские реквизиты: ключи расчётного и корреспондентского счетов по БИК верны, длины 20/20/9, строки с ведущими нулями у БИК", accountOk((l.bik ?? "").slice(-3), l.account ?? "") && accountOk(`0${(l.bik ?? "").slice(4, 6)}`, l.corrAccount ?? "") && l.bik?.length === 9 && l.bik.startsWith("0") && (l.bankName ?? "") !== "");
  check("адреса согласованы: юридический адрес — то же здание, что адрес отеля в настройках (индекс, город, улица), с номером помещения; название организации совпадает с подвалом («Панорама»)", Boolean(l.legalAddress?.includes(address.postalCode) && l.legalAddress.includes(address.city) && l.legalAddress.includes(address.street) && /помещение/.test(l.legalAddress)) && l.name === siteConfig.legal?.name);

  // Применение набора
  const fresh = openRaw("p-fresh.db");
  handoffLegalDetails(fresh);
  const report = applyPresentationDataset(fresh);
  const docs = listDocuments(fresh);
  check("применение к свежей базе: реквизиты заменены презентационными, четыре документа добавлены, показаны, в нужном порядке", report.legal === "применено" && report.documents.startsWith("применено") && JSON.stringify(readLegalDetails(fresh)) === JSON.stringify(normalizeLegal(PRESENTATION_LEGAL)) && docs.map((d) => d.title).join(" | ") === PRESENTATION_DOCUMENTS.map((d) => d.title).join(" | ") && docs.every((d) => d.isPublished), JSON.stringify(report));
  check("назначение «Правила проживания» — у первого документа и только у него; размеры — фактические размеры файлов", docs[0].purpose === "stay_rules" && docs.slice(1).every((d) => d.purpose === null) && docs.every((d, i) => d.bytes === fs.statSync(path.join(PRESENTATION_PDF_DIR, PRESENTATION_DOCUMENTS[i].file)).size && readDocumentFile(fresh, d.id, true)!.content.equals(fs.readFileSync(path.join(PRESENTATION_PDF_DIR, PRESENTATION_DOCUMENTS[i].file)))));
  const before = fingerprint(fresh);
  const again = applyPresentationDataset(fresh);
  check("повторное применение ничего не меняет и не дублирует документы (реквизиты уже не «как из конфига», документы уже есть)", again.legal.startsWith("пропущено") && again.documents.startsWith("пропущено") && fingerprint(fresh) === before && listDocuments(fresh).length === 4);
  fresh.close();

  // Данные владельца не затираются
  const edited = openRaw("p-edited.db");
  handoffLegalDetails(edited);
  saveLegalDetails(edited, { ...(readLegalDetails(edited) as LegalDetails), name: "«Правка владельца»" }, readLegalVersion(edited));
  const editedBefore = JSON.stringify(readLegalDetails(edited));
  const editedReport = applyPresentationDataset(edited);
  check("реквизиты, изменённые владельцем, не перезаписываются (документы при этом добавляются, у них нет владельца)", editedReport.legal.startsWith("пропущено") && JSON.stringify(readLegalDetails(edited)) === editedBefore && editedReport.documents.startsWith("применено"));
  edited.close();

  const cleared = openRaw("p-cleared.db");
  handoffLegalDetails(cleared);
  clearLegalDetails(cleared, readLegalVersion(cleared));
  const clearedReport = applyPresentationDataset(cleared);
  check("очищенные владельцем реквизиты не восстанавливаются набором", clearedReport.legal.startsWith("пропущено") && readLegalDetails(cleared) === null);
  cleared.close();

  const owned = openRaw("p-owned.db");
  handoffLegalDetails(owned);
  const ownerPdf = pdf("owner document");
  const ownerDoc = createDocument(owned, { title: "Договор владельца", content: ownerPdf, sha256: sha256(ownerPdf) });
  if (!ownerDoc.ok) throw new Error("не создался документ владельца");
  updateDocument(owned, ownerDoc.document.id, 1, { isPublished: true });
  const ownedBefore = JSON.stringify(listDocuments(owned));
  const ownedReport = applyPresentationDataset(owned);
  check(
    "документы владельца не переименовываются, не заменяются и не дополняются фиктивными (есть хоть один — ни один презентационный не добавляется)",
    ownedReport.documents.startsWith("пропущено") && JSON.stringify(listDocuments(owned)) === ownedBefore && listDocuments(owned).length === 1 && readDocumentFile(owned, ownerDoc.document.id, false)!.content.equals(ownerPdf)
  );
  owned.close();

  const variants = openRaw("p-variants.db");
  handoffLegalDetails(variants);
  applyPresentationDataset(variants, { withoutRulesPurpose: true, withoutBank: true });
  const variantLegal = readLegalDetails(variants);
  check("варианты стенда: без назначения «Правила проживания» и без банковских полей", listDocuments(variants).every((d) => d.purpose === null) && Boolean(variantLegal) && !("account" in (variantLegal as object)) && !("bankName" in (variantLegal as object)) && !("bik" in (variantLegal as object)) && !("corrAccount" in (variantLegal as object)));
  variants.close();

  // Не seed: пустая база после настоящей инициализации презентационных данных не содержит
  const site = initSite("pr-init");
  const initState = readDb(site, (db) => ({ docs: db.prepare("SELECT COUNT(*) FROM documents").pluck().get() as number, legal: db.prepare("SELECT inn FROM legal_details").pluck().get() as string }));
  check("пустая база после полной инициализации (миграции, переходы, первый запуск): фиктивных документов нет, реквизиты — только исходные из конфига, не презентационные", initState.docs === 0 && initState.legal === siteConfig.legal?.inn && initState.legal !== l.inn, JSON.stringify(initState));
  const importers: string[] = [];
  for (const root of ["lib", "app", "components", "config"]) {
    const walk = (dir: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (/\.(ts|tsx)$/.test(entry.name) && /scripts\/presentation|presentation\/(apply|data)/.test(fs.readFileSync(full, "utf-8"))) importers.push(full);
      }
    };
    walk(path.join(process.cwd(), root));
  }
  check("код сайта, миграции и переходы не подключают презентационный набор (его применяет только явный сценарий)", importers.length === 0, importers.join(", "));
}

function partDisposition(): void {
  console.log("\n7. Content-Disposition из названия:");
  const hostile = ["../../etc/passwd", 'a"b\r\nSet-Cookie: x=1', "\u202Efdp.exe", "...", "Правила проживания", "я".repeat(300), "C:\\Windows\\a.pdf", "a/b\\c"];
  const shape = /^(inline|attachment); filename="([A-Za-z0-9._ -]*)"; filename\*=UTF-8''([A-Za-z0-9%._~-]*)$/;
  let allOk = true;
  const problems: string[] = [];
  for (const title of hostile) {
    const header = contentDisposition(title, "inline");
    const match = shape.exec(header);
    const name = documentFileName(title);
    const decoded = match ? decodeURIComponent(match[3]) : "";
    const safe = Boolean(match) && !/[\r\n"\\/]/.test(decoded) && decoded === name && name.endsWith(".pdf") && !name.startsWith(".") && !/[\u202A-\u202E\u2066-\u2069]/.test(decoded);
    if (!safe) {
      allOk = false;
      problems.push(`${JSON.stringify(title)} → ${header}`);
    }
  }
  check("враждебные названия дают безопасный заголовок: без путей, кавычек, переводов строк, направляющих символов", allOk, problems.join("; "));
  check("название только кириллицей — нейтральное запасное имя", contentDisposition("Правила проживания").includes('filename="document.pdf"'));
}

/** Обновление существующей базы: перенос реквизитов уже выполнен прежним кодом (без банковских колонок), владелец правил */
async function verifyUpgrade(dbPath: string, label: string): Promise<void> {
  const before = readDb(dbPath, (db) => ({
    columns: (db.prepare("PRAGMA table_info(legal_details)").all() as { name: string }[]).map((c) => c.name),
    row: db.prepare("SELECT * FROM legal_details").get() as Record<string, unknown> | undefined,
    version: db.prepare("SELECT revision FROM legal_details_version").pluck().get() as number | undefined,
    marker: db.prepare("SELECT value, updated_at FROM legacy_handoff WHERE key = 'legal_details'").get() as { value: string; updated_at: string } | undefined,
  }));
  check(`${label}: исходное состояние — прежняя таблица без банковских колонок, перенос выполнен (метка)`, !before.columns.includes("account") && !before.columns.includes("corr_account") && before.marker !== undefined, before.columns.join());

  const first = await worker("open", dbPath);
  const after = readDb(dbPath, (db) => ({
    columns: (db.prepare("PRAGMA table_info(legal_details)").all() as { name: string }[]).map((c) => c.name),
    row: db.prepare("SELECT * FROM legal_details").get() as Record<string, unknown> | undefined,
    version: db.prepare("SELECT revision FROM legal_details_version").pluck().get() as number | undefined,
    marker: db.prepare("SELECT value, updated_at FROM legacy_handoff WHERE key = 'legal_details'").get() as { value: string; updated_at: string } | undefined,
    integrity: db.prepare("PRAGMA integrity_check").pluck().get(),
  }));
  check(`${label}: открытие новым кодом без ошибок; колонки дописаны в конец в нужном порядке`, first.exit === 0 && after.columns.join() === [...before.columns, "account", "bank_name", "bik", "corr_account"].join(), after.columns.join());
  if (before.row) {
    check(
      `${label}: прежние реквизиты и правки владельца не изменились ни в одном поле; банковские поля пусты`,
      Object.entries(before.row).every(([key, value]) => after.row?.[key] === value) && ["account", "bank_name", "bik", "corr_account"].every((c) => after.row?.[c] === null),
      JSON.stringify(after.row)
    );
  } else {
    check(`${label}: очищенные реквизиты остались очищенными (конфиг их не вернул)`, after.row === undefined);
  }
  check(`${label}: версия и метка переноса прежние (повторного переноса поверх правок нет), база цела`, after.version === before.version && after.marker?.value === before.marker?.value && after.marker?.updated_at === before.marker?.updated_at && after.integrity === "ok");

  const second = await worker("open", dbPath);
  const again = readDb(dbPath, (db) => JSON.stringify([db.prepare("SELECT * FROM legal_details").all(), db.prepare("SELECT * FROM legal_details_version").all(), db.prepare("SELECT * FROM legacy_handoff WHERE key = 'legal_details'").all()]));
  check(`${label}: повторное открытие ничего не меняет`, second.exit === 0 && again === JSON.stringify([after.row ? [after.row] : [], [{ id: 1, revision: after.version }], [{ key: "legal_details", value: after.marker?.value, updated_at: after.marker?.updated_at }]]));

  if (after.row) {
    const db = new Database(dbPath, { timeout: 20_000 });
    try {
      const saved = saveLegalDetails(db, { ...(readLegalDetails(db) as LegalDetails), ...BANK }, readLegalVersion(db));
      const read = readLegalDetails(db);
      check(`${label}: после обновления банковские реквизиты записываются с версией и читаются строками с нулями`, saved.ok && read?.account === BANK.account && read.bik === BANK.bik && read.bankName === BANK.bankName && read.corrAccount === BANK.corrAccount);
    } finally {
      db.close();
    }
  }
}

async function partUpgrade(): Promise<void> {
  console.log("\n5а. Обновление существующей схемы реквизитов (банковские колонки):");
  // Прежняя версия: перенос выполнен, колонок банка нет, владелец правил, версия выросла
  const simulated = initSite("u-site");
  const edit = new Database(simulated, { timeout: 20_000 });
  try {
    for (const column of ["account", "bank_name", "bik", "corr_account"]) edit.exec(`ALTER TABLE legal_details DROP COLUMN ${column}`);
    edit.prepare("UPDATE legal_details SET name = ?, legal_address = ?, category = ? WHERE id = 1").run("«Правка владельца»", "г. Тест, ул. Владельца, 9", "Пять звёзд");
    edit.prepare("UPDATE legal_details_version SET revision = 7 WHERE id = 1").run();
  } finally {
    edit.close();
  }
  await verifyUpgrade(simulated, "прежняя схема, правки владельца");

  // Прежняя версия, реквизиты очищены владельцем: строки нет, метка есть
  const cleared = initSite("u-cleared");
  const clear = new Database(cleared, { timeout: 20_000 });
  try {
    for (const column of ["account", "bank_name", "bik", "corr_account"]) clear.exec(`ALTER TABLE legal_details DROP COLUMN ${column}`);
    clear.prepare("DELETE FROM legal_details WHERE id = 1").run();
    clear.prepare("UPDATE legal_details_version SET revision = 3 WHERE id = 1").run();
  } finally {
    clear.close();
  }
  await verifyUpgrade(cleared, "прежняя схема, реквизиты очищены");

  // База, настоящим образом созданная прежним кодом (если путь передан: GUESTS_PREV_DB — копия такой базы во временной папке)
  const prev = process.env.GUESTS_PREV_DB;
  if (prev && fs.existsSync(prev)) {
    const copy = path.join(WORK, "u-prev", "data", "hotel.db");
    fs.mkdirSync(path.dirname(copy), { recursive: true });
    fs.copyFileSync(prev, copy);
    await verifyUpgrade(copy, "база, созданная прежним кодом");
  } else {
    console.log("  (GUESTS_PREV_DB не задан: база от прежнего кода не проверялась, только её имитация)");
  }
}

async function partBackup(): Promise<void> {
  console.log("\n8. Резервная копия и восстановление (media:backup, media:verify, media:restore):");
  const dbPath = initSite("b-site");
  const mediaDir = path.join(path.dirname(dbPath), "media");
  fs.mkdirSync(mediaDir, { recursive: true });

  const seed = new Database(dbPath, { timeout: 20_000 });
  const docs: { title: string; content: Buffer }[] = [
    { title: "Условия бронирования", content: pdf("terms", 300_000) },
    { title: "Правила проживания", content: pdf("rules", 5_000) },
    { title: "Политика", content: pdf("privacy", 2_500_000) },
  ];
  const made = docs.map((d) => (createDocument(seed, { title: d.title, content: d.content, sha256: sha(d.content) }) as { ok: true; document: { id: string; revision: number } }).document);
  updateDocument(seed, made[1].id, 1, { isPublished: true, purpose: "stay_rules" });
  updateDocument(seed, made[0].id, 1, { isPublished: true });
  reorderDocuments(seed, listDocuments(seed).map((d) => d.id), [made[2].id, made[0].id, made[1].id]);
  const changed: LegalDetails = { ...ENTREPRENEUR, name: "Петров Пётр Петрович", ...BANK };
  saveLegalDetails(seed, changed, readLegalVersion(seed));
  const liveBefore = {
    docs: seed.prepare("SELECT id, title, content, bytes, sha256, is_published, sort_order, purpose, revision FROM documents ORDER BY id").all(),
    legal: seed.prepare("SELECT * FROM legal_details").all(),
    version: seed.prepare("SELECT * FROM legal_details_version").all(),
    marker: seed.prepare("SELECT key FROM legacy_handoff WHERE key = 'legal_details'").all(),
  };
  seed.close();

  const tsx = path.join(BIN, "tsx");
  const run = (script: string, args: string[]) => spawnSync(tsx, [script, ...args], { env: env(dbPath), encoding: "utf-8" });
  const outDir = path.join(WORK, "b-backups");
  const backup = run("scripts/media-backup.ts", [`--out=${outDir}`]);
  check("npm run media:backup на базе с документами — копия создана", backup.status === 0, `${backup.stdout}${backup.stderr}`.slice(-600));
  const dir = fs.readdirSync(outDir).map((n) => path.join(outDir, n))[0];
  check("копия — одна папка с manifest.json и hotel.db", Boolean(dir) && fs.existsSync(path.join(dir, "manifest.json")) && fs.existsSync(path.join(dir, "hotel.db")));

  const verifyLive = run("scripts/media-verify.ts", []);
  check("npm run media:verify живой базы: «Согласовано», документы не мешают", verifyLive.status === 0, `${verifyLive.stdout}${verifyLive.stderr}`.slice(-400));
  const verifyBackup = run("scripts/media-verify.ts", [`--backup=${dir}`]);
  check("npm run media:verify --backup — копия цела", verifyBackup.status === 0, `${verifyBackup.stdout}${verifyBackup.stderr}`.slice(-400));
  const verifyOnly = run("scripts/media-restore.ts", [`--from=${dir}`, "--verify-only"]);
  check("npm run media:restore --verify-only — копия цела", verifyOnly.status === 0, `${verifyOnly.stdout}${verifyOnly.stderr}`.slice(-400));

  const restoredDb = path.join(WORK, "b-restored", "hotel.db");
  const restoredMedia = path.join(WORK, "b-restored", "media");
  const restore = run("scripts/media-restore.ts", [`--from=${dir}`, `--db=${restoredDb}`, `--media=${restoredMedia}`]);
  check("npm run media:restore в новое место — восстановлено", restore.status === 0, `${restore.stdout}${restore.stderr}`.slice(-600));
  const restored = readDb(restoredDb, (db) => ({
    docs: db.prepare("SELECT id, title, content, bytes, sha256, is_published, sort_order, purpose, revision FROM documents ORDER BY id").all() as { id: string; content: Buffer }[],
    legal: db.prepare("SELECT * FROM legal_details").all(),
    version: db.prepare("SELECT * FROM legal_details_version").all(),
    marker: db.prepare("SELECT key FROM legacy_handoff WHERE key = 'legal_details'").all(),
    integrity: db.prepare("PRAGMA integrity_check").pluck().get(),
  }));
  const before = liveBefore.docs as { id: string; content: Buffer }[];
  check(
    "документы после восстановления совпадают побайтово (содержимое, хэш, показ, порядок, назначение, версия)",
    restored.docs.length === before.length && restored.docs.every((d, i) => d.content.equals(before[i].content) && JSON.stringify({ ...d, content: undefined }) === JSON.stringify({ ...before[i], content: undefined })) && restored.docs.every((d) => sha(d.content) === (d as unknown as { sha256: string }).sha256),
    `${restored.docs.length}/${before.length}`
  );
  check("реквизиты, версия и метка после восстановления совпадают, база цела", JSON.stringify(restored.legal) === JSON.stringify(liveBefore.legal) && JSON.stringify(restored.version) === JSON.stringify(liveBefore.version) && restored.marker.length === 1 && restored.integrity === "ok" && (restored.legal[0] as { name: string }).name === changed.name);
  const bankRow = restored.legal[0] as { account: string; bank_name: string; bik: string; corr_account: string };
  check("банковские реквизиты после восстановления — строки с ведущими нулями, как записаны", bankRow.account === BANK.account && bankRow.bik === BANK.bik && bankRow.corr_account === BANK.corrAccount && bankRow.bank_name === BANK.bankName && typeof bankRow.account === "string");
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
  chunked?: boolean;
}

function req(method: string, url: string, options: Options = {}): Promise<Reply> {
  serverLog += `\n[проверка] ${method} ${url}\n`;
  return new Promise((resolve, reject) => {
    const payload = options.json !== undefined ? Buffer.from(JSON.stringify(options.json)) : options.body;
    const headers: Record<string, string> = { ...(options.headers ?? {}) };
    if (options.json !== undefined) headers["content-type"] = "application/json";
    if (payload && !options.chunked) headers["content-length"] = String(payload.length);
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
    if (payload && options.chunked) {
      for (let i = 0; i < payload.length; i += 65536) request.write(payload.subarray(i, i + 65536));
      request.end();
    } else request.end(payload);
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

const docUrl = (id: string) => `/documents/${id}.pdf`;
const ctx = { db: "" };
const withDb = <T,>(read: (db: Database.Database) => T): T => readDb(ctx.db, read);
const countDocs = () => withDb((db) => db.prepare("SELECT COUNT(*) FROM documents").pluck().get() as number);
const rowOf = (id: string) => withDb((db) => db.prepare("SELECT * FROM documents WHERE id = ?").get(id) as { id: string; revision: number; title: string; purpose: string | null; is_published: number; sha256: string; content: Buffer } | undefined);
const legalVersion = () => withDb((db) => (db.prepare("SELECT revision FROM legal_details_version").pluck().get() as number | undefined) ?? 0);
const fp = () => withDb((db) => fingerprint(db));

/** Добавить документ через ручку; возвращает id */
async function addDoc(title: string, content: Buffer): Promise<{ id: string; revision: number; status: number; json: Record<string, unknown> }> {
  const r = await req("POST", `/api/admin/documents?title=${encodeURIComponent(title)}`, { body: content });
  const document = (r.json.document ?? {}) as { id?: string; revision?: number };
  return { id: document.id ?? "", revision: document.revision ?? 0, status: r.status, json: r.json };
}
const patchDoc = (id: string, revision: number, body: Record<string, unknown>) => req("PATCH", `/api/admin/documents/${id}`, { json: { revision, ...body } });
const rev = (id: string) => rowOf(id)?.revision ?? -1;

async function httpAccess(): Promise<void> {
  console.log("\nБ1. Доступ: без входа 401, без своего Origin 403, ничего не записано:");
  const seed = pdf("access");
  const before = fp();
  const ghost = "a".repeat(24);
  const attempts: [string, string, Options][] = [
    ["POST", "/api/admin/documents?title=x", { body: seed, noCookie: true }],
    ["PATCH", `/api/admin/documents/${ghost}`, { json: { revision: 1, title: "x" }, noCookie: true }],
    ["PUT", `/api/admin/documents/${ghost}/file?revision=1`, { body: seed, noCookie: true }],
    ["DELETE", `/api/admin/documents/${ghost}?revision=1`, { noCookie: true }],
    ["PUT", "/api/admin/documents/order", { json: { expected: [], order: [] }, noCookie: true }],
    ["GET", `/api/admin/documents/${ghost}/file`, { noCookie: true }],
    ["PUT", "/api/admin/legal-details", { json: {}, noCookie: true }],
    ["DELETE", "/api/admin/legal-details?revision=1", { noCookie: true }],
  ];
  const statuses: string[] = [];
  for (const [method, url, options] of attempts) statuses.push(`${method} ${(await req(method, url, options)).status}`);
  check("все ручки без входа — 401, база не изменилась", statuses.every((s) => s.endsWith("401")) && fp() === before, statuses.join(", "));

  const login = await req("POST", "/api/admin/auth/login", { json: ADMIN, noCookie: true });
  check("вход в админку", login.status === 200 && cookie !== "", String(login.status));

  const noOrigin = await req("POST", "/api/admin/documents?title=x", { body: seed, origin: null });
  const foreign = await req("POST", "/api/admin/documents?title=x", { body: seed, origin: "http://evil.example" });
  const legalForeign = await req("PUT", "/api/admin/legal-details", { json: {}, origin: "http://evil.example" });
  const orderForeign = await req("PUT", "/api/admin/documents/order", { json: { expected: [], order: [] }, origin: null });
  check("со входом, но без Origin или с чужим — 403 (загрузка, реквизиты, порядок), база не изменилась", [noOrigin, foreign, legalForeign, orderForeign].every((r) => r.status === 403) && fp() === before && countDocs() === 0, [noOrigin, foreign, legalForeign, orderForeign].map((r) => r.status).join());
  const adminPreview = await req("GET", `/api/admin/documents/${ghost}/file`);
  check("админский просмотр несуществующего — 404", adminPreview.status === 404);
}

async function httpUpload(): Promise<void> {
  console.log("\nБ2. Загрузка: отказы без следов, обрыв, лимит:");
  const good = pdf("upload", 4000);
  const before = fp();
  const text = Buffer.from("Это просто текст".repeat(200));
  const r1 = await req("POST", `/api/admin/documents?title=${encodeURIComponent("Текст")}`, { body: text });
  check("текст под видом PDF — 422 not_pdf с понятным сообщением", r1.status === 422 && r1.json.error === "not_pdf" && typeof r1.json.message === "string", `${r1.status} ${r1.text.slice(0, 120)}`);
  const r2 = await req("POST", `/api/admin/documents?title=${encodeURIComponent("Обрезанный")}`, { body: good.subarray(0, 1800) });
  check("обрезанный PDF — 422 truncated", r2.status === 422 && r2.json.error === "truncated");
  const r3 = await req("POST", `/api/admin/documents?title=${encodeURIComponent("Пусто")}`, { body: Buffer.alloc(0) });
  check("пустое тело — 400 empty", r3.status === 400 && r3.json.error === "empty", `${r3.status} ${r3.text.slice(0, 100)}`);
  const big = Buffer.concat([good.subarray(0, 100), Buffer.alloc(MAX_DOCUMENT_BYTES + 1, 0x20)]);
  const r4 = await req("POST", `/api/admin/documents?title=${encodeURIComponent("Большой")}`, { body: big }).catch(() => null);
  check("файл больше 10 МБ (с Content-Length) — 413 too_large", r4 !== null && r4.status === 413 && r4.json.error === "too_large", r4 ? `${r4.status}` : "соединение сброшено");
  const r5 = await req("POST", `/api/admin/documents?title=${encodeURIComponent("Большой")}`, { body: big, chunked: true }).catch(() => null);
  check("то же без Content-Length (chunked) — отказ по реально прочитанным байтам", r5 !== null && r5.status === 413, r5 ? `${r5.status}` : "соединение сброшено");
  const titles = ["", "   ", "я".repeat(121)];
  const rt = await Promise.all(titles.map((t) => req("POST", `/api/admin/documents?title=${encodeURIComponent(t)}`, { body: good })));
  check("пустое и слишком длинное (121) название — 400 invalid_title", rt.every((r) => r.status === 400 && r.json.error === "invalid_title"), rt.map((r) => r.status).join());
  check("ни один отказ ничего не записал", fp() === before && countDocs() === 0);

  // Обрыв: заявлено 3 МБ, отправлен 1 МБ и соединение разорвано
  await new Promise<void>((resolve) => {
    const request = http.request(
      { host: "127.0.0.1", port, method: "POST", path: `/api/admin/documents?title=${encodeURIComponent("Оборванный")}`, headers: { "content-length": String(3 * 1024 * 1024), cookie, origin: `http://127.0.0.1:${port}` } },
      () => undefined
    );
    request.on("error", () => resolve());
    request.write(good.subarray(0, 1000));
    request.write(Buffer.alloc(1024 * 1024, 0x20));
    setTimeout(() => {
      request.destroy();
      resolve();
    }, 300);
  });
  await sleep(600);
  check("обрыв посреди загрузки: в базе ничего не появилось", countDocs() === 0 && fp() === before);

  const ok = await addDoc("Условия бронирования", good);
  check("после обрыва и отказов слоты свободны: корректный PDF принят — 201, скрыт, версия 1, адрес /documents/<id>.pdf, хэша в ответе нет", ok.status === 201 && ok.id !== "" && ok.revision === 1 && (ok.json.document as { isPublished: boolean; url: string; sha256?: string }).isPublished === false && (ok.json.document as { url: string }).url === docUrl(ok.id) && !("sha256" in (ok.json.document as object)), JSON.stringify(ok.json).slice(0, 200));
}

async function httpDelivery(): Promise<{ id: string }> {
  console.log("\nБ3. Публичная выдача: скрытый и удалённый — 404, ETag/304 только у опубликованного, замена под тем же адресом:");
  const v1 = pdf("delivery v1", 6000);
  const created = await addDoc("Правила: проживание «тест»", v1);
  const id = created.id;
  check("добавлен документ для выдачи", created.status === 201, JSON.stringify(created.json));

  const hidden = await req("GET", docUrl(id));
  check("скрытый документ по публичному адресу — 404, без кэширования", hidden.status === 404 && /no-store/.test(String(hidden.headers["cache-control"])));
  const hiddenDl = await req("GET", `${docUrl(id)}?download=1`, { noCookie: true });
  check("скрытый документ в режиме скачивания — тоже 404", hiddenDl.status === 404);
  const preview = await req("GET", `/api/admin/documents/${id}/file`);
  check("админский просмотр скрытого работает: 200, те же байты, private/no-store", preview.status === 200 && preview.body.equals(v1) && /no-store/.test(String(preview.headers["cache-control"])) && /private/.test(String(preview.headers["cache-control"])));
  const previewNoLogin = await req("GET", `/api/admin/documents/${id}/file`, { noCookie: true });
  check("админский просмотр без входа — 401 (публичный адрес скрытого при этом по-прежнему 404)", previewNoLogin.status === 401);

  const shown = await patchDoc(id, rev(id), { isPublished: true });
  check("показ документа — 200", shown.status === 200 && rowOf(id)?.is_published === 1);
  const pub = await req("GET", docUrl(id), { noCookie: true });
  const etag = String(pub.headers.etag);
  const disposition = String(pub.headers["content-disposition"]);
  check(
    "публичная выдача без входа: 200, байты совпадают, application/pdf, nosniff, no-cache, ETag = sha256, длина верна",
    pub.status === 200 && pub.body.equals(v1) && pub.headers["content-type"] === "application/pdf" && pub.headers["x-content-type-options"] === "nosniff" && /no-cache/.test(String(pub.headers["cache-control"])) && etag === `"${sha(v1)}"` && pub.headers["content-length"] === String(v1.length),
    `${pub.status} ${etag}`
  );
  check("Content-Disposition: inline, имя из названия, безопасный вид", /^inline; filename="[A-Za-z0-9._ -]*"; filename\*=UTF-8''[A-Za-z0-9%._~-]+$/.test(disposition) && decodeURIComponent(disposition.split("UTF-8''")[1]) === "Правила проживание «тест».pdf", disposition);
  // Два режима одного адреса: просмотр (inline) и явное скачивание (?download=1, attachment) — одна безопасная выдача
  const expectedName = "Правила проживание «тест».pdf";
  const dl = await req("GET", `${docUrl(id)}?download=1`, { noCookie: true });
  const dlDisposition = String(dl.headers["content-disposition"]);
  check(
    "?download=1 — attachment с тем же безопасным именем; байты, ETag, тип и nosniff те же",
    dl.status === 200 && /^attachment; filename="[A-Za-z0-9._ -]*"; filename\*=UTF-8''[A-Za-z0-9%._~-]+$/.test(dlDisposition) && decodeURIComponent(dlDisposition.split("UTF-8''")[1]) === expectedName && dl.body.equals(v1) && dl.headers.etag === etag && dl.headers["content-type"] === "application/pdf" && dl.headers["x-content-type-options"] === "nosniff",
    dlDisposition
  );
  const modes = await Promise.all(["?download=0", "?download=true", "?download=", "?foo=1"].map((q) => req("GET", `${docUrl(id)}${q}`, { noCookie: true })));
  check("любое другое значение параметра — просмотр (inline); адрес документа от режима не зависит", modes.every((r) => r.status === 200 && String(r.headers["content-disposition"]).startsWith("inline;") && r.body.equals(v1)), modes.map((r) => String(r.headers["content-disposition"]).slice(0, 12)).join());
  const dl304 = await req("GET", `${docUrl(id)}?download=1`, { noCookie: true, headers: { "if-none-match": etag } });
  const dlHead = await req("HEAD", `${docUrl(id)}?download=1`, { noCookie: true });
  check("скачивание: тот же ETag даёт 304 без тела; HEAD — attachment без тела", dl304.status === 304 && dl304.body.length === 0 && dlHead.status === 200 && dlHead.body.length === 0 && String(dlHead.headers["content-disposition"]).startsWith("attachment;"));
  const adminDl = await req("GET", `/api/admin/documents/${id}/file?download=1`);
  check("админский просмотр остаётся просмотром (inline, private/no-store) и под входом", adminDl.status === 200 && String(adminDl.headers["content-disposition"]).startsWith("inline;") && /private/.test(String(adminDl.headers["cache-control"])));
  const head = await req("HEAD", docUrl(id), { noCookie: true });
  check("HEAD: 200, без тела, те же заголовки", head.status === 200 && head.body.length === 0 && head.headers.etag === etag);
  const same = await req("GET", docUrl(id), { noCookie: true, headers: { "if-none-match": etag } });
  const weak = await req("GET", docUrl(id), { noCookie: true, headers: { "if-none-match": `W/${etag}` } });
  const star = await req("GET", docUrl(id), { noCookie: true, headers: { "if-none-match": "*" } });
  const other = await req("GET", docUrl(id), { noCookie: true, headers: { "if-none-match": '"deadbeef"' } });
  check("If-None-Match: тот же ETag, слабый и «*» — 304 без тела; чужой ETag — 200", [same, weak, star].every((r) => r.status === 304 && r.body.length === 0) && other.status === 200);

  await patchDoc(id, rev(id), { isPublished: false });
  const staleHidden = await req("GET", docUrl(id), { noCookie: true, headers: { "if-none-match": etag } });
  const staleHiddenDl = await req("GET", `${docUrl(id)}?download=1`, { noCookie: true, headers: { "if-none-match": etag } });
  check("после скрытия запрос со старым ETag получает 404, а не 304 — и при просмотре, и при скачивании", staleHidden.status === 404 && staleHiddenDl.status === 404);
  await patchDoc(id, rev(id), { isPublished: true });

  const v2 = pdf("delivery v2", 9000);
  const replaced = await req("PUT", `/api/admin/documents/${id}/file?revision=${rev(id)}`, { body: v2 });
  const after = await req("GET", docUrl(id), { noCookie: true });
  check(
    "замена файла: тот же адрес отдаёт НОВЫЕ байты и новый ETag; название, показ сохранены",
    replaced.status === 200 && after.status === 200 && after.body.equals(v2) && after.headers.etag === `"${sha(v2)}"` && after.headers.etag !== etag && rowOf(id)?.is_published === 1 && rowOf(id)?.title === "Правила: проживание «тест»"
  );
  const oldTag = await req("GET", docUrl(id), { noCookie: true, headers: { "if-none-match": etag } });
  check("запрос со старым ETag после замены — 200 с новой версией, не 304; старая версия не отдаётся", oldTag.status === 200 && oldTag.body.equals(v2) && !oldTag.body.equals(v1));

  const staleReplace = await req("PUT", `/api/admin/documents/${id}/file?revision=1`, { body: pdf("из старой вкладки") });
  check("замена по устаревшей версии — 409, прежний файл отдаётся", staleReplace.status === 409 && (await req("GET", docUrl(id), { noCookie: true })).body.equals(v2));
  const brokenReplace = await req("PUT", `/api/admin/documents/${id}/file?revision=${rev(id)}`, { body: Buffer.from("не pdf".repeat(300)) });
  const cutReplace = await req("PUT", `/api/admin/documents/${id}/file?revision=${rev(id)}`, { body: v1.subarray(0, 1500) });
  const stillV2 = await req("GET", docUrl(id), { noCookie: true });
  check("замена не-PDF и обрезанным файлом — 422, прежний PDF цел и отдаётся", brokenReplace.status === 422 && cutReplace.status === 422 && stillV2.body.equals(v2));
  const noRevision = await req("PUT", `/api/admin/documents/${id}/file`, { body: v2 });
  check("замена без версии — 400", noRevision.status === 400);

  const odd = ["%2e%2e%2fetc%2fpasswd.pdf?download=1", `${"A".repeat(24)}.pdf`, `${"a".repeat(23)}.pdf`, `${id}`, `${id}.PDF`, `${id}.pdf.exe`, `${"b".repeat(24)}.pdf`];
  const oddStatuses: number[] = [];
  for (const name of odd) oddStatuses.push((await req("GET", `/documents/${name}`, { noCookie: true })).status);
  check("странные и несуществующие имена — 404", oddStatuses.every((s) => s === 404), oddStatuses.join());

  const staleDelete = await req("DELETE", `/api/admin/documents/${id}?revision=1`);
  check("удаление по устаревшей версии — 409, документ отдаётся", staleDelete.status === 409 && (await req("GET", docUrl(id), { noCookie: true })).status === 200);
  return { id };
}

async function httpVersions(id: string): Promise<void> {
  console.log("\nБ4. Конфликты версий, назначение, порядок, гонки по HTTP:");
  const r = rev(id);
  const [a, b] = await Promise.all([patchDoc(id, r, { title: "Вкладка 1" }), patchDoc(id, r, { title: "Вкладка 2" })]);
  check("два переименования с одной версией: одно 200, другое 409", [a.status, b.status].sort().join() === "200,409", `${a.status},${b.status}`);
  const noKeys = await req("PATCH", `/api/admin/documents/${id}`, { json: { revision: rev(id), lol: 1 } });
  check("лишний ключ в теле — 400", noKeys.status === 400);

  // Гонка замены и удаления
  let bothOk = 0;
  let consistent = true;
  for (let i = 0; i < 4; i++) {
    const fresh = await addDoc(`Гонка ${i}`, pdf(`race ${i}`));
    const rv = rev(fresh.id);
    const [rep, del] = await Promise.all([req("PUT", `/api/admin/documents/${fresh.id}/file?revision=${rv}`, { body: pdf(`race new ${i}`) }), req("DELETE", `/api/admin/documents/${fresh.id}?revision=${rv}`)]);
    if (rep.status === 200 && del.status === 200) bothOk++;
    const row = rowOf(fresh.id);
    if (del.status === 200 ? row !== undefined : row === undefined || row.revision !== rv + 1) consistent = false;
    if (row) await req("DELETE", `/api/admin/documents/${fresh.id}?revision=${row.revision}`);
  }
  check("замена против удаления с одной версией (4 раунда): никогда не обе, итог согласован", bothOk === 0 && consistent);

  // Назначение
  const holder = await addDoc("Держатель назначения", pdf("holder"));
  const claimant = await addDoc("Претендент", pdf("claimant"));
  const set = await patchDoc(holder.id, rev(holder.id), { purpose: "stay_rules" });
  check("назначение «Правила проживания» скрытому документу — 200", set.status === 200 && rowOf(holder.id)?.purpose === "stay_rules");
  const taken = await patchDoc(claimant.id, rev(claimant.id), { purpose: "stay_rules" });
  const holderInfo = taken.json.holder as { title?: string } | undefined;
  check("второй документ с тем же назначением — 409 purpose_taken с названием держателя, ничего не изменилось", taken.status === 409 && taken.json.error === "purpose_taken" && holderInfo?.title === "Держатель назначения" && rowOf(claimant.id)?.purpose === null && rowOf(holder.id)?.purpose === "stay_rules");
  const holderRev = rev(holder.id);
  const transferred = await patchDoc(claimant.id, rev(claimant.id), { purpose: "stay_rules", transferPurpose: true });
  check("явный перенос — 200, назначение у претендента, у держателя снято, версия держателя выросла", transferred.status === 200 && rowOf(claimant.id)?.purpose === "stay_rules" && rowOf(holder.id)?.purpose === null && rev(holder.id) === holderRev + 1 && (transferred.json.movedFrom as { id?: string } | null)?.id === holder.id);
  const oldTabHolder = await patchDoc(holder.id, holderRev, { title: "Из старой вкладки" });
  check("вкладка со старой версией бывшего держателя — 409", oldTabHolder.status === 409);

  // Порядок
  const ids = () => withDb((db) => db.prepare("SELECT id FROM documents ORDER BY sort_order, created_at, id").pluck().all() as string[]);
  const current = ids();
  const [first, second, ...rest] = current;
  const turn1 = await req("PUT", "/api/admin/documents/order", { json: { expected: current, order: [second, first, ...rest] } });
  const turn2 = await req("PUT", "/api/admin/documents/order", { json: { expected: current, order: [...rest, first, second] } });
  check("две перестановки при одном составе: первая 200, вторая 409 stale", turn1.status === 200 && turn2.status === 409 && ids().join() === [second, first, ...rest].join(), `${turn1.status},${turn2.status}`);
  const badOrder = await req("PUT", "/api/admin/documents/order", { json: { expected: ids(), order: [first, first, ...rest] } });
  check("порядок не из состава — 400, порядок прежний", badOrder.status === 400 && ids().join() === [second, first, ...rest].join());
  const garbage = await req("PUT", "/api/admin/documents/order", { json: { expected: ["x"], order: ["x"] } });
  check("не-id в порядке — 400", garbage.status === 400);

  // Лимит
  const filler: string[] = [];
  const room = MAX_DOCUMENTS - countDocs();
  for (let i = 0; i < room; i++) filler.push((await addDoc(`Наполнитель ${i}`, pdf(`fill ${i}`))).id);
  check(`документов ровно ${MAX_DOCUMENTS}`, countDocs() === MAX_DOCUMENTS);
  const over = await addDoc("Лишний", pdf("over"));
  check("21-й документ — 409 limit_reached, строки нет", over.status === 409 && over.json.error === "limit_reached" && countDocs() === MAX_DOCUMENTS);
  const burst = await Promise.all(filler.slice(0, 2).map((fid) => req("DELETE", `/api/admin/documents/${fid}?revision=${rev(fid)}`)));
  const [x, y] = await Promise.all([addDoc("Гонка лимита 1", pdf("limit race 1")), addDoc("Гонка лимита 2", pdf("limit race 2"))]);
  check("после удаления двух: два добавления разом проходят оба (19 → 20 ≤ 20, без лимитного отказа)", burst.every((r) => r.status === 200) && x.status === 201 && y.status === 201 && countDocs() === MAX_DOCUMENTS, `${x.status},${y.status}`);
  const last = await Promise.all([addDoc("Последний 1", pdf("l1")), addDoc("Последний 2", pdf("l2"))]);
  check("при 20 из 20 оба разом — 409, число прежнее", last.every((r) => r.status === 409) && countDocs() === MAX_DOCUMENTS);
}

async function httpLegal(): Promise<void> {
  console.log("\nБ5. Реквизиты по HTTP: правка, версия, очистка, повторное заполнение:");
  const body = (version: number, patch: Record<string, unknown> = {}) => ({
    version, form: "company", formShort: "ООО", formLabel: "Общество с ограниченной ответственностью", name: "«Проверка»", inn: "7700000000", kpp: "770001001", ogrn: "1027700000000", ogrnip: "",
    legalAddress: "г. Тест, ул. Юридическая, 5", registryNumber: "", registryHref: "", category: "", account: "", bankName: "", bik: "", corrAccount: "", ...patch,
  });
  const home = async () => (await req("GET", "/", { noCookie: true })).text;
  const v0 = legalVersion();
  check("на новой базе реквизиты перенесены из конфига: версия 1, строка в подвале", v0 === 1 && (await home()).includes(`ИНН ${siteConfig.legal!.inn}`), String(v0));

  const before = fp();
  const bad = await req("PUT", "/api/admin/legal-details", { json: body(v0, { inn: "12", kpp: "x", registryNumber: "", registryHref: "https://example.com", name: " " }) });
  const fields = Object.keys((bad.json.fields ?? {}) as object).sort().join();
  check("неверные поля — 400 invalid_fields с ошибками по полям; ничего не записано", bad.status === 400 && bad.json.error === "invalid_fields" && fields === "inn,kpp,name,registryHref" && fp() === before, `${bad.status} ${fields}`);
  const extra = await req("PUT", "/api/admin/legal-details", { json: { ...body(v0), lol: 1 } });
  check("лишний ключ — 400", extra.status === 400 && fp() === before);

  const saved = await req("PUT", "/api/admin/legal-details", { json: body(v0) });
  check("правка — 200, версия +1", saved.status === 200 && saved.json.version === v0 + 1 && legalVersion() === v0 + 1);
  const footer = await home();
  const details = await req("GET", "/legal/details", { noCookie: true });
  const guests = (await req("GET", "/guests", { noCookie: true })).text;
  check("новые реквизиты видны без пересборки: подвал, /legal/details, секция на /guests с юридическим адресом", footer.includes("«Проверка»") && footer.includes("ИНН 7700000000") && details.status === 200 && details.text.includes("7700000000") && guests.includes("«Проверка»") && guests.includes("г. Тест, ул. Юридическая, 5") && guests.includes("Скопировать реквизиты") && guests.includes('href="#guests-requisites"'));

  const stale = await req("PUT", "/api/admin/legal-details", { json: body(v0, { name: "«Из старой вкладки»" }) });
  const staleClear = await req("DELETE", `/api/admin/legal-details?revision=${v0}`);
  check("запись и очистка по устаревшей версии — 409, реквизиты прежние", stale.status === 409 && staleClear.status === 409 && (await home()).includes("«Проверка»"));

  // Банковские реквизиты: те же ручка, форма и версия, что у остальных реквизитов
  const requisiteLabels = (html: string) => [...(/<section id="guests-requisites"[\s\S]*?<\/section>/.exec(html)?.[0] ?? "").matchAll(/<dt[^>]*>([^<]+)<\/dt>/g)].map((m) => m[1]);
  const noBankPage = (await req("GET", "/guests", { noCookie: true })).text;
  const noBankDetails = await req("GET", "/legal/details", { noCookie: true });
  check("банковские поля не заполнены: на /guests и /legal/details их строк нет", !requisiteLabels(noBankPage).some((l) => /Расчётный|Банк|БИК|Корреспондентский/.test(l)) && !noBankDetails.text.includes("Банковские реквизиты"));
  const beforeBad = fp();
  const badBank = await req("PUT", "/api/admin/legal-details", { json: body(legalVersion(), { account: "1".repeat(19), bik: "12ab", corrAccount: "7", bankName: "я".repeat(151) }) });
  const badFields = Object.keys((badBank.json.fields ?? {}) as object).sort().join();
  check("неверные банковские поля — 400 с ошибками у своих полей, ничего не записано", badBank.status === 400 && badFields === "account,bankName,bik,corrAccount" && fp() === beforeBad, `${badBank.status} ${badFields}`);

  const bankVersion = legalVersion();
  const BANK_FORM = { account: "0000 0000 0000 0000 0001", bankName: "Банк «Тест»", bik: "000000001", corrAccount: "0000-0000-0000-0000-0002" };
  const bankSave = await req("PUT", "/api/admin/legal-details", { json: body(bankVersion, BANK_FORM) });
  check("сохранение банковских реквизитов вместе с остальными — 200, версия +1", bankSave.status === 200 && bankSave.json.version === bankVersion + 1);
  const stored = withDb((db) => db.prepare("SELECT account, bank_name, bik, corr_account, typeof(account) AS t, typeof(bik) AS tb FROM legal_details").get() as Record<string, string>);
  check("в базе — строки с ведущими нулями (текст, не число)", stored.account === BANK.account && stored.bik === BANK.bik && stored.corr_account === BANK.corrAccount && stored.bank_name === BANK.bankName && stored.t === "text" && stored.tb === "text", JSON.stringify(stored));
  const bankPage = (await req("GET", "/guests", { noCookie: true })).text;
  check(
    "/guests: общий блок с /contacts — подписи по колонкам: Юридический адрес; ИНН, ОГРН, КПП; Расчётный счёт, Корреспондентский счёт, БИК (название организации и банка — заголовки колонок)",
    requisiteLabels(bankPage).join() === "Юридический адрес,ИНН,ОГРН,КПП,Расчётный счёт,Корреспондентский счёт,БИК" && bankPage.includes(BANK.account) && bankPage.includes(BANK.corrAccount) && bankPage.includes("Банк «Тест»"),
    requisiteLabels(bankPage).join()
  );
  const reqHtml = (html: string) => /<section id="guests-requisites"[\s\S]*?<\/section>/.exec(html)?.[0] ?? "";
  check(
    "реквизиты на странице — три колонки в общем блоке (логотип и адрес · организация · банк): container query, три колонки с 48rem, названия организации и банка — заголовки колонок; старых двух карточек и пояснения нет",
    /@container/.test(reqHtml(bankPage)) && /@\[48rem\]:grid-cols-3/.test(reqHtml(bankPage)) && reqHtml(bankPage).includes("Банк «Тест»") && !reqHtml(bankPage).includes("Юридическая информация") && !reqHtml(bankPage).includes("Банковские реквизиты") && !reqHtml(bankPage).includes("Юридическая информация и банковские реквизиты отеля") && !/<h3/.test(reqHtml(bankPage))
  );
  check("без банковских полей банковской колонки нет: две колонки (логотип с адресом, организация), три колонки не задаются", !/@\[48rem\]:grid-cols-3/.test(reqHtml(noBankPage)) && /@\[32rem\]:grid-cols-2/.test(reqHtml(noBankPage)) && !reqHtml(noBankPage).includes("Банк «Тест»") && !requisiteLabels(noBankPage).some((l) => /Расчётный|БИК|Корреспондентский/.test(l)));
  const copyBtn = /<button[^>]*data-copy[^>]*>(?:(?!<\/button>)[\s\S])*Скопировать реквизиты(?:(?!<\/button>)[\s\S])*<\/button>/.exec(reqHtml(bankPage))?.[0] ?? "";
  const reqHead = /<div class="mb-4 flex[^"]*"><h2 id="guests-requisites-heading"[^>]*>Реквизиты<\/h2>(?:(?!<\/div>)[\s\S])*<\/div>/.exec(reqHtml(bankPage))?.[0] ?? "";
  check(
    "«Скопировать реквизиты» — тот же компонент, что на /contacts, в строке заголовка справа (на узком экране ниже); результат — общее уведомление «Реквизиты скопированы», а не подпись на кнопке и не отдельная строка",
    copyBtn !== "" && reqHead.includes("Скопировать реквизиты") && /sm:flex-row sm:items-center sm:justify-between/.test(reqHead) && !copyBtn.includes("invisible") && !reqHtml(bankPage).includes('aria-live="polite" class="sr-only"') && bankPage.includes("Реквизиты скопированы") && bankPage.includes('role="status"')
  );
  check("«Скопировать реквизиты» получает и банковские строки (в том же порядке, ведущие нули целы)", bankPage.includes(`Расчётный счёт: ${BANK.account}`) && bankPage.includes(`БИК: ${BANK.bik}`) && bankPage.includes(`Корреспондентский счёт: ${BANK.corrAccount}`) && bankPage.indexOf("Расчётный счёт: ") < bankPage.indexOf("БИК: "));
  const bankDetails = await req("GET", "/legal/details", { noCookie: true });
  check("/legal/details: группа «Банковские реквизиты» со всеми четырьмя строками", bankDetails.status === 200 && bankDetails.text.includes("Банковские реквизиты") && bankDetails.text.includes(BANK.account) && bankDetails.text.includes(BANK.bik) && bankDetails.text.includes("Банк «Тест»") && bankDetails.text.includes(BANK.corrAccount));
  const bankHome = await home();
  check("подвал прежний: банковских реквизитов в нём нет", !bankHome.includes(BANK.account) && !bankHome.includes(BANK.bik) && bankHome.includes("ИНН 7700000000"));
  const adminBank = await req("GET", "/admin/legal");
  check("в админке поля «Расчётный счёт», «Банк», «БИК», «Корреспондентский счёт» открыты с сохранёнными значениями", adminBank.status === 200 && ["Расчётный счёт", "Корреспондентский счёт", "БИК"].every((t) => adminBank.text.includes(t)) && adminBank.text.includes(`value="${BANK.account}"`) && adminBank.text.includes(`value="${BANK.bik}"`));
  const staleBank = await req("PUT", "/api/admin/legal-details", { json: body(bankVersion, { ...BANK_FORM, account: "99999999999999999999" }) });
  check("банковская запись по устаревшей версии — 409, значения прежние", staleBank.status === 409 && withDb((db) => db.prepare("SELECT account FROM legal_details").pluck().get()) === BANK.account);
  const onlyAccount = await req("PUT", "/api/admin/legal-details", { json: body(legalVersion(), { account: BANK.account }) });
  const partialPage = (await req("GET", "/guests", { noCookie: true })).text;
  check("заполнен только счёт — выводится только «Расчётный счёт», остальных банковских строк нет", onlyAccount.status === 200 && requisiteLabels(partialPage).join() === "Юридический адрес,ИНН,ОГРН,КПП,Расчётный счёт");
  const refillBank = await req("PUT", "/api/admin/legal-details", { json: body(legalVersion(), BANK_FORM) });
  check("банковские поля возвращены для проверки очистки", refillBank.status === 200);

  const oldTab = legalVersion();
  const cleared = await req("DELETE", `/api/admin/legal-details?revision=${oldTab}`);
  const detailsGone = await req("GET", "/legal/details", { noCookie: true });
  const guestsGone = (await req("GET", "/guests", { noCookie: true })).text;
  const footerGone = await home();
  check(
    "очистка: подвал без строки, /legal/details — 404, на /guests нет секции и якоря «Реквизиты», юридический адрес не подменяется адресом отеля",
    cleared.status === 200 && !footerGone.includes("ИНН 7700000000") && detailsGone.status === 404 && !guestsGone.includes('id="guests-requisites"') && !guestsGone.includes('href="#guests-requisites"') && !guestsGone.includes("Юридический адрес"),
    `${cleared.status} ${detailsGone.status}`
  );
  const adminNoLegal = await req("GET", "/admin/legal");
  check("админка при очищенных реквизитах: пояснение «Реквизиты не указаны», форма пуста и доступна для заполнения", adminNoLegal.status === 200 && adminNoLegal.text.includes("Реквизиты не указаны") && !adminNoLegal.text.includes("Очистить реквизиты…"));
  check("в базе: строки нет, метка перехода осталась", withDb((db) => db.prepare("SELECT COUNT(*) FROM legal_details").pluck().get() === 0 && db.prepare("SELECT COUNT(*) FROM legacy_handoff WHERE key = 'legal_details'").pluck().get() === 1));

  const reopen = await worker("open", ctx.db);
  check("повторное открытие базы (полная инициализация) реквизиты из конфига НЕ возвращает", reopen.exit === 0 && withDb((db) => db.prepare("SELECT COUNT(*) FROM legal_details").pluck().get() === 0));
  const afterReopen = await req("GET", "/guests", { noCookie: true });
  check("и страница по-прежнему без реквизитов", !afterReopen.text.includes('id="guests-requisites"'));

  const refill = await req("PUT", "/api/admin/legal-details", { json: body(legalVersion(), { name: "«Заново»", form: "entrepreneur", inn: "770000000000", ogrnip: "304770000000000", kpp: "", ogrn: "" }) });
  const oldTabSave = await req("PUT", "/api/admin/legal-details", { json: body(oldTab, { name: "«Затирание»" }) });
  const refilled = await home();
  check("повторное заполнение — 200, на сайте новые реквизиты; вкладка, открытая до очистки, получает 409 и не затирает", refill.status === 200 && oldTabSave.status === 409 && refilled.includes("Заново") && !refilled.includes("Затирание"), `${refill.status} ${oldTabSave.status}`);
  const afterRefillBank = withDb((db) => db.prepare("SELECT account, bank_name, bik, corr_account FROM legal_details").get() as Record<string, unknown>);
  check("общая очистка убрала и банковские поля: после повторного заполнения без них они пусты и на сайте их нет", Object.values(afterRefillBank).every((v) => v === null) && !requisiteLabels((await req("GET", "/guests", { noCookie: true })).text).some((l) => /Расчётный|Банк|БИК|Корреспондентский/.test(l)));
  check("после повторного заполнения /legal/details снова есть, секция «Реквизиты» вернулась", (await req("GET", "/legal/details", { noCookie: true })).status === 200 && (await req("GET", "/guests", { noCookie: true })).text.includes('id="guests-requisites"'));
}

function sectionIds(html: string): string[] {
  return [...html.matchAll(/<section id="(guests-[a-z-]+)"/g)].map((m) => m[1]);
}
function anchorHrefs(html: string): string[] {
  const nav = /<nav aria-label="Разделы страницы"[^>]*>([\s\S]*?)<\/nav>/.exec(html)?.[1] ?? "";
  return [...nav.matchAll(/href="#([^"]+)"/g)].map((m) => m[1]);
}

async function httpPage(): Promise<void> {
  console.log("\nБ6. Страница /guests: структура, пустые секции и якоря, документы, ссылка на правила:");
  // Чистое состояние: все документы удалены, реквизиты — только что заполненные заново (ИП)
  for (const row of withDb((db) => db.prepare("SELECT id, revision FROM documents").all() as { id: string; revision: number }[])) await req("DELETE", `/api/admin/documents/${row.id}?revision=${row.revision}`);
  check("документов нет", countDocs() === 0);

  const anonymousAdmin = await req("GET", "/admin/legal", { noCookie: true });
  check("страница админки без входа — редирект на вход", [302, 307, 308].includes(anonymousAdmin.status) && String(anonymousAdmin.headers.location).includes("/admin/login"), `${anonymousAdmin.status} ${anonymousAdmin.headers.location}`);
  const adminEmpty = await req("GET", "/admin/legal");
  check(
    "админка «Реквизиты и документы», документов нет: заголовок, форма реквизитов с текущими значениями, «Добавить документ», пустое состояние, пункт в меню",
    adminEmpty.status === 200 && adminEmpty.text.includes("Реквизиты и документы") && adminEmpty.text.includes("Реквизиты организации") && adminEmpty.text.includes("Добавить документ") && adminEmpty.text.includes("Документов пока нет") && adminEmpty.text.includes('href="/admin/legal"') && adminEmpty.text.includes("Документов: 0 из 20"),
    String(adminEmpty.status)
  );
  check("форма реквизитов открыта с текущими значениями (ИНН и наименование из базы стоят в полях)", adminEmpty.text.includes('value="770000000000"') && adminEmpty.text.includes("«Заново»"));

  const empty = await req("GET", "/guests", { noCookie: true });
  const sections = sectionIds(empty.text);
  check("страница открывается: H1 «Информация для гостей», вступление, крошки «Главная → Гостям»", empty.status === 200 && /<h1[^>]*>Информация для гостей<\/h1>/.test(empty.text) && empty.text.includes(guestsPageConfig.intro) && /aria-label="Хлебные крошки"/.test(empty.text) && /aria-current="page"[^>]*>Гостям</.test(empty.text), String(empty.status));
  check("пункт «Гостям» в навигации и подвал на месте (существующие шапка и подвал)", empty.text.includes('href="/guests"') && /<footer/.test(empty.text));
  check("без документов секции «Документы» нет; реквизиты есть (заполнены); порядок секций как в конфиге", sections.join() === "guests-facts,guests-booking,guests-stay,guests-rules,guests-faq,guests-requisites", sections.join());
  check("якоря: только показанные секции, в порядке секций, каждый ведёт на существующий id", anchorHrefs(empty.text).join() === "guests-booking,guests-stay,guests-rules,guests-faq,guests-requisites" && anchorHrefs(empty.text).every((a) => empty.text.includes(`id="${a}"`)), anchorHrefs(empty.text).join());
  check("якоря: одна строка без переноса, не sticky", /flex-nowrap/.test(empty.text) && /overflow-x-auto/.test(empty.text) && !/sticky/.test((/<nav aria-label="Разделы страницы"[\s\S]*?<\/nav>/.exec(empty.text) ?? ["sticky"])[0]));
  check(
    "ключевая информация: четыре карточки, значения видны сразу (без accordion); заезд и выезд — одна строка из stayPolicy",
    empty.text.includes(`Заезд ${siteConfig.stayPolicy.checkIn} · Выезд ${siteConfig.stayPolicy.checkOut}`) && empty.text.includes("Подтверждаем бронирование после проверки доступности") && empty.text.includes("Размещение с детьми доступно") && empty.text.includes("По предварительному согласованию")
  );
  // Кнопки accordion страницы — с id «…-trigger»; у шапки свои кнопки с aria-expanded
  const buttons = [...empty.text.matchAll(/<button[^>]*-trigger"[^>]*aria-expanded="(true|false)"[^>]*aria-controls="([^"]+)"/g)];
  const controlled = buttons.filter((b) => empty.text.includes(`id="${b[2]}"`));
  check("accordion: все кнопки свёрнуты, у каждой aria-controls указывает на панель region", buttons.length === 20 && buttons.every((b) => b[1] === "false") && controlled.length === buttons.length, `${buttons.length}/${controlled.length}`);
  // Шрифт названий: основной текстовый (font-sans) на кнопке и на названии — не на h3 (его класс перебивает неслойное h1–h4 serif), и без serif-классов
  const triggers = [...empty.text.matchAll(/<button[^>]*-trigger"[^>]*>[\s\S]*?<\/button>/g)].map((m) => m[0]);
  check(
    "название каждого пункта accordion набрано основным текстовым шрифтом (font-sans на кнопке и на названии, semibold), serif-классов нет",
    triggers.length === 20 && triggers.every((t) => /<button[^>]*class="[^"]*\bfont-sans\b/.test(t) && /<span class="[^"]*\bfont-sans\b[^"]*font-semibold/.test(t) && !/font-serif|font-heading/.test(t)),
    String(triggers.length)
  );
  const accordionH3 = [...empty.text.matchAll(/<h3 class="([^"]*)"><button[^>]*-trigger"/g)].map((m) => m[1]);
  check("заголовок h3 пункта не пытается задать шрифт сам (его перебьёт глобальное h1–h4), класс шрифта — у дочерних", accordionH3.length === 20 && accordionH3.every((c) => !/font-/.test(c)));
  const countIn = (id: string) => ((new RegExp(`<section id="guests-${id}"[\\s\\S]*?</section>`).exec(empty.text)?.[0] ?? "").match(/ id="[^"]*-trigger"/g) ?? []).length;
  check("число пунктов на странице: бронирование — 6, заселение — 6, вопросы — 8", countIn("booking") === 6 && countIn("stay") === 6 && countIn("faq") === 8, `${countIn("booking")}/${countIn("stay")}/${countIn("faq")}`);
  const faqHtml = /<section id="guests-faq"[\s\S]*?<\/section>/.exec(empty.text)?.[0] ?? "";
  check("FAQ: две колонки по четыре на desktop (lg:grid-cols-2, четыре и четыре пункта), одна колонка на телефоне", /lg:grid-cols-2/.test(faqHtml) && (faqHtml.split('<div class="flex min-w-0 flex-col gap-3">')[1] ?? "").match(/ id="[^"]*-trigger"/g)?.length === 4 && (faqHtml.split('<div class="flex min-w-0 flex-col gap-3">')[2] ?? "").match(/ id="[^"]*-trigger"/g)?.length === 4);
  const mainHtml = /<main[\s\S]*?<\/main>/.exec(empty.text)?.[0] ?? "";
  const visibleText = mainHtml.replace(/<script[\s\S]*?<\/script>/g, "").replace(/<[^>]+>/g, " ");
  check("публичных пометок нет: ни «Пример», ни плашки «Демонстрационный сайт», ни «Здесь отель»; ссылки «Полные правила» без документа нет", !/Пример|ДЕМО|DEMO|Демонстрационный|не документ отеля|Здесь отель/.test(visibleText) && !visibleText.includes("Полные правила проживания"));
  // Страница /contacts появилась (задача Contacts): флаг SECTION_HAS_PAGE.contacts включён, ссылка «Перейти в контакты» выводится и ведёт на неё
  check("FAQ «другой вопрос»: реальные телефон и мессенджеры из глобальных контактов; страница /contacts есть — «Перейти в контакты» ведёт на /contacts", /href="tel:[^"]+"/.test(mainHtml) && /href="https:\/\/t\.me\//.test(mainHtml) && visibleText.includes("Перейти в контакты") && mainHtml.includes('href="/contacts"'));
  const visible = /<main[\s\S]*?<\/main>/.exec(empty.text)?.[0].replace(/<[^>]+>/g, " ") ?? "";
  const stripped = visible.replaceAll(siteConfig.stayPolicy.checkIn, "").replaceAll(siteConfig.stayPolicy.checkOut, "").replace("с 23:00 до 08:00", "");
  check("в тексте страницы нет вымышленных обязательств: кроме времени из stayPolicy — ни часов (кроме времени тишины из утверждённых правил), ни сумм, ни процентов, ни сроков в днях", !/\d{1,2}[:.]\d{2}/.test(stripped) && !/\d+\s*(%|₽|руб|дн)/.test(stripped), stripped.match(/.{20}\d{1,2}[:.]\d{2}.{20}|.{20}\d+\s*(%|₽|руб|дн).{20}/)?.[0] ?? "");

  // Документы
  const longTitle = "Д".repeat(118);
  const a = await addDoc("Условия бронирования", pdf("page a", 3000));
  const b = await addDoc("Правила проживания", pdf("page b", 3000));
  const c = await addDoc(longTitle, pdf("page c"));
  const hiddenOnly = (await req("GET", "/guests", { noCookie: true })).text;
  check("все документы скрыты — секции «Документы», якоря и ссылок нет", !hiddenOnly.includes('id="guests-documents"') && !hiddenOnly.includes('href="#guests-documents"') && !hiddenOnly.includes("/documents/"));

  await patchDoc(a.id, rev(a.id), { isPublished: true });
  await patchDoc(c.id, rev(c.id), { isPublished: true });
  const list = (await req("GET", "/guests", { noCookie: true })).text;
  check(
    "показаны два документа: секция и якорь «Документы», названия, «PDF · КБ», ссылки со скачиванием; скрытый «Правила проживания» не виден",
    list.includes('id="guests-documents"') && anchorHrefs(list).includes("guests-documents") && list.includes("Условия бронирования") && list.includes(longTitle) && /PDF · \d+ КБ/.test(list) && list.includes(`href="${docUrl(a.id)}"`) && !list.includes(docUrl(b.id)),
    anchorHrefs(list).join()
  );
  check("длинное название выведено целиком (не обрезано)", list.includes(longTitle));
  // Каждая карточка: два независимых действия, ни одна ссылка не вложена в другую
  const docsSection = /<section id="guests-documents"[\s\S]*?<\/section>/.exec(list)?.[0] ?? "";
  const cards = docsSection.split("<li ").slice(1);
  const nested = cards.some((card) => /<a [^>]*>(?:(?!<\/a>)[\s\S])*<a /.test(card));
  check(
    "документы: у карточки две отдельные ссылки — просмотр (новая вкладка, адрес без параметров) и скачивание (?download=1, атрибут download, подпись для диктора); вложенных ссылок нет",
    cards.length === 2 && !nested && cards.every((card) => (card.match(/<a /g) ?? []).length === 2 && /<a href="\/documents\/[0-9a-f]{24}\.pdf"[^>]*target="_blank"[^>]*rel="noopener noreferrer"/.test(card) && /<a href="\/documents\/[0-9a-f]{24}\.pdf\?download=1"[^>]*download/.test(card) && /class="sr-only">Скачать: /.test(card)),
    `${cards.length} карточек, вложенные: ${nested}`
  );
  check("подпись кнопки скачивания называет документ и размер (PDF, N КБ)", cards.every((card) => /Скачать: [^<]+ \(PDF, \d+ КБ\)/.test(card)));
  check("карточка документа переносит слова (break-words, min-w-0)", /break-words/.test(list) && /min-w-0/.test(list));

  const noLink = list.includes("Полные правила проживания");
  await patchDoc(b.id, rev(b.id), { purpose: "stay_rules" });
  const hiddenRules = (await req("GET", "/guests", { noCookie: true })).text;
  check("назначение есть, но документ скрыт — ссылки «Полные правила проживания» нет", !noLink && !hiddenRules.includes("Полные правила проживания"));
  await patchDoc(b.id, rev(b.id), { isPublished: true });
  const withRules = (await req("GET", "/guests", { noCookie: true })).text;
  check("документ показан — ссылка «Полные правила проживания» ведёт на его адрес и открывается в новой вкладке", withRules.includes("Полные правила проживания") && withRules.includes(`href="${docUrl(b.id)}"`) && /target="_blank"/.test(withRules) && /rel="noopener noreferrer"/.test(withRules));
  await patchDoc(b.id, rev(b.id), { isPublished: false });
  const hiddenAgain = (await req("GET", "/guests", { noCookie: true })).text;
  check("скрыт снова — ссылка исчезла сразу", !hiddenAgain.includes("Полные правила проживания") && !hiddenAgain.includes(docUrl(b.id)));
  await patchDoc(b.id, rev(b.id), { isPublished: true });

  const ids = () => withDb((db) => db.prepare("SELECT id FROM documents ORDER BY sort_order, created_at, id").pluck().all() as string[]);
  const reversed = [...ids()].reverse();
  await req("PUT", "/api/admin/documents/order", { json: { expected: ids(), order: reversed } });
  const ordered = (await req("GET", "/guests", { noCookie: true })).text;
  const expectedOrder = reversed.filter((id) => [a.id, b.id, c.id].includes(id)).map(docUrl);
  // Только секция «Документы»: ссылка «Полные правила» выше ведёт на тот же адрес и порядок списка не показывает
  const documentsHtml = /<section id="guests-documents"[\s\S]*?<\/section>/.exec(ordered)?.[0] ?? "";
  const hrefOrder = [...documentsHtml.matchAll(/href="(\/documents\/[0-9a-f]{24}\.pdf)"/g)].map((m) => m[1]);
  check("порядок документов на странице — порядок владельца", hrefOrder.join() === expectedOrder.join(), hrefOrder.join());

  const adminList = await req("GET", "/admin/legal");
  const rows = adminList.text.split("<li ").length - 1;
  check(
    "админка со списком документов: все три (скрытые и показанные) с действиями «Скрыть/Показать», «Открыть», «Заменить PDF», «Переименовать», «Удалить…», назначением и размером",
    adminList.status === 200 && adminList.text.includes("Документов: 3 из 20") && rows >= 3 && adminList.text.includes("Условия бронирования") && adminList.text.includes(longTitle) && adminList.text.includes("Скрыть с сайта") && adminList.text.includes("Заменить PDF") && adminList.text.includes("Переименовать") && adminList.text.includes("Удалить…") && adminList.text.includes(`/api/admin/documents/${a.id}/file`) && /PDF · \d+ КБ/.test(adminList.text),
    `${adminList.status}`
  );
  check("админка предупреждает: скачанные копии отозвать нельзя; проверка не гарантирует исправность файла", adminList.text.includes("отозвать нельзя") && adminList.text.includes("не его содержимое"));

  await req("DELETE", `/api/admin/documents/${b.id}?revision=${rev(b.id)}`);
  const deleted = await req("GET", docUrl(b.id), { noCookie: true });
  const afterDelete = (await req("GET", "/guests", { noCookie: true })).text;
  check("удалён документ «Правила»: публичный адрес — 404, ссылка и строка списка исчезли", deleted.status === 404 && !afterDelete.includes(docUrl(b.id)) && !afterDelete.includes("Полные правила проживания"));
}

async function httpFinish(): Promise<void> {
  console.log("\nБ7. Итог:");
  const integrity = withDb((db) => db.prepare("PRAGMA integrity_check").pluck().get());
  check("целостность базы после всех действий", integrity === "ok", String(integrity));
  const errors = serverLog.split("\n").filter((line) => /\[documents\]|Unhandled|⨯|TypeError|Error:/.test(line) && !/ВАЖНО/.test(line));
  check("в журнале сервера нет ошибок записи и необработанных исключений", errors.length === 0, errors.slice(0, 5).join(" | "));
}

// ── Презентационный стенд end-to-end ─────────────────────────────────────────────────────────

/** Поднимает настоящий стенд (`scripts/guests-presentation.ts`) в нужном варианте и проверяет страницы, документы и админку */
async function standCheck(variant: "full" | "empty" | "no-rules" | "no-bank"): Promise<void> {
  console.log(`\nВ. Презентационный стенд, вариант «${variant}» (настоящая команда стенда, свой порт, временная база):`);
  const standPort = await freePort();
  const child = spawn(path.join(BIN, "tsx"), ["scripts/guests-presentation.ts", `--variant=${variant}`, `--port=${standPort}`], {
    env: { ...process.env, PRESENTATION_DIST_DIR: DIST_DIR },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let out = "";
  child.stdout?.on("data", (d) => (out += d));
  child.stderr?.on("data", (d) => (out += d));
  const exited = new Promise<void>((resolve) => child.on("exit", () => resolve()));
  const deadline = Date.now() + 240_000;
  while (Date.now() < deadline && !/Остановить стенд/.test(out) && child.exitCode === null) await sleep(500);
  if (!/Остановить стенд/.test(out)) {
    child.kill("SIGTERM");
    throw new Error(`Стенд (${variant}) не поднялся:\n${out.slice(-1500)}`);
  }

  const savedPort = port;
  const savedCookie = cookie;
  port = standPort;
  cookie = "";
  try {
    const creds = /вход: (\S+) \/ (\S+)/.exec(out);
    check("стенд напечатал адреса, вход в админку и пояснение применения набора", Boolean(creds) && /страница:\s+http:\/\/127\.0\.0\.1:\d+\/guests/.test(out) && /применение набора:/.test(out), out.slice(-400));
    const page = await req("GET", "/guests", { noCookie: true });
    const text = (/<main[\s\S]*?<\/main>/.exec(page.text)?.[0] ?? "").replace(/<script[\s\S]*?<\/script>/g, "").replace(/<[^>]+>/g, " ");
    check("страница открывается; публичных меток нет: ни «ДЕМО», «Пример», «DEMO», «Демонстрационный», «не документ отеля»", page.status === 200 && !FORBIDDEN_PRESENTATION.test(text), String(page.status));
    const home = await req("GET", "/", { noCookie: true });
    const sections = sectionIds(page.text);
    const docsHtml = /<section id="guests-documents"[\s\S]*?<\/section>/.exec(page.text)?.[0] ?? "";
    const reqSection = /<section id="guests-requisites"[\s\S]*?<\/section>/.exec(page.text)?.[0] ?? "";
    const rulesSection = /<section id="guests-rules"[\s\S]*?<\/section>/.exec(page.text)?.[0] ?? "";
    const l = PRESENTATION_LEGAL;
    if (l.form !== "company") throw new Error("ожидается организация");
    const files = PRESENTATION_DOCUMENTS.map((d) => fs.readFileSync(path.join(PRESENTATION_PDF_DIR, d.file)));
    const rulesPoints = [...rulesSection.matchAll(/<span class="min-w-0 break-words">([^<]+)<\/span>/g)].map((m) => m[1]);
    check("четыре правила на странице дословно, в любом варианте стенда", rulesPoints.join(" | ") === "Соблюдайте тишину с 23:00 до 08:00. | Курение в номерах и общих зонах запрещено. | Бережно относитесь к имуществу отеля. | Посещение гостей регулируется правилами проживания.", rulesPoints.join(" | "));

    if (variant === "empty") {
      check("реквизитов и документов нет: секций «Реквизиты» и «Документы», якорей и ссылок на документы нет", !sections.includes("guests-requisites") && !sections.includes("guests-documents") && !page.text.includes('href="#guests-requisites"') && !page.text.includes('href="#guests-documents"') && !page.text.includes("/documents/") && !text.includes("Полные правила проживания"));
    } else {
      const titles = [...docsHtml.matchAll(/leading-snug">([^<]+)<span class="sr-only"> \(PDF, откроется/g)].map((m) => m[1]);
      const sizes = [...docsHtml.matchAll(/PDF · ([^<]+)</g)].map((m) => m[1]);
      check("«Документы»: четыре документа в нужном порядке с точными названиями", titles.join(" | ") === PRESENTATION_DOCUMENTS.map((d) => d.title).join(" | "), titles.join(" | "));
      check("размер каждого документа — фактический размер файла (не примерный)", sizes.join() === files.map((f) => formatDocumentSize(f.length)).join(), `${sizes.join()} / ${files.map((f) => formatDocumentSize(f.length)).join()}`);
      const hrefs = [...docsHtml.matchAll(/<a href="(\/documents\/[0-9a-f]{24}\.pdf)"[^>]*target="_blank"/g)].map((m) => m[1]);
      const downloads = [...docsHtml.matchAll(/<a href="(\/documents\/[0-9a-f]{24}\.pdf\?download=1)"[^>]*download/g)].map((m) => m[1]);
      check("у каждого документа две отдельные ссылки: просмотр и скачивание (?download=1)", hrefs.length === 4 && downloads.length === 4 && downloads.every((d, i) => d === `${hrefs[i]}?download=1`));
      let served = true;
      for (let i = 0; i < hrefs.length; i++) {
        const view = await req("GET", hrefs[i], { noCookie: true });
        const dl = await req("GET", downloads[i], { noCookie: true });
        if (!(view.status === 200 && view.body.equals(files[i]) && String(view.headers["content-disposition"]).startsWith("inline;") && dl.status === 200 && dl.body.equals(files[i]) && String(dl.headers["content-disposition"]).startsWith("attachment;"))) served = false;
      }
      check("каждый документ отдаётся по своему адресу: просмотр inline, скачивание attachment, байты равны файлу набора", served);
      const rulesButton = rulesSection.match(/<a href="(\/documents\/[0-9a-f]{24}\.pdf)"[^>]*>\s*Полные правила проживания/)?.[1];
      if (variant === "no-rules") {
        check("без назначения «Правила проживания» кнопки «Полные правила проживания →» нет, правила остались", !rulesSection.includes("Полные правила проживания") && rulesPoints.length === 4);
      } else {
        check("кнопка «Полные правила проживания →» под правилами ведёт на документ «Правила проживания»", rulesButton === hrefs[0] && rulesSection.indexOf("Бережно") < rulesSection.indexOf("Полные правила проживания"), String(rulesButton));
      }
      check("реквизиты — общий блок с вымышленным комплектом без нулей", [`ООО «Панорама»`, l.inn, l.kpp, l.ogrn, l.legalAddress ?? ""].every((v) => reqSection.includes(v)) && !reqSection.includes("Юридическая информация") && !/(?<!\d)0{9,}(?!\d)/.test(reqSection));
      if (variant === "no-bank") {
        check("без банковских полей: банковской колонки нет, три колонки не задаются", !/@\[48rem\]:grid-cols-3/.test(reqSection) && !reqSection.includes("Расчётный счёт") && !reqSection.includes(l.account ?? "?"));
      } else {
        check("три колонки реквизитов, банковские значения с ведущими нулями", [l.account ?? "", l.bankName ?? "", l.bik ?? "", l.corrAccount ?? ""].every((v) => reqSection.includes(v)) && /@\[48rem\]:grid-cols-3/.test(reqSection));
      }
      check("подвал: строка организации с вымышленным ИНН и ОГРН, без нулей", home.text.includes(`ООО «Панорама» · ИНН ${l.inn} · ОГРН ${l.ogrn}`) && !home.text.includes("ИНН 0000000000"));
      const details = await req("GET", "/legal/details", { noCookie: true });
      check("/legal/details: те же реквизиты (и банковская группа, если она есть)", details.status === 200 && details.text.includes(l.inn) && details.text.includes(l.ogrn) && (variant === "no-bank" ? !details.text.includes("Банковские реквизиты") : details.text.includes(l.account ?? "?") && details.text.includes("Банковские реквизиты")));
      if (creds) {
        const login = await req("POST", "/api/admin/auth/login", { json: { email: creds[1], password: creds[2] }, noCookie: true });
        const admin = await req("GET", "/admin/legal");
        check("админка стенда открывается; в ней четыре документа и реквизиты набора — вручную заполнять нечего", login.status === 200 && admin.status === 200 && PRESENTATION_DOCUMENTS.every((d) => admin.text.includes(d.title)) && admin.text.includes(`value="${l.inn}"`) && (variant === "no-bank" || admin.text.includes(`value="${l.account}"`)), `${login.status}/${admin.status}`);
      }
    }
  } finally {
    port = savedPort;
    cookie = savedCookie;
  }

  child.kill("SIGTERM");
  await Promise.race([exited, sleep(30_000)]);
  await sleep(500);
  const leftovers = fs.readdirSync(os.tmpdir()).filter((n) => n.startsWith("panorama-guests-presentation-") && fs.existsSync(path.join(os.tmpdir(), n, "data", "hotel.db")));
  check("Ctrl+C: стенд остановлен, сервер и временная база убраны", /временная папка удалена/.test(out) && leftovers.length === 0 && child.exitCode !== null, leftovers.join());
}

// ── Запуск ────────────────────────────────────────────────────────────────────────────────────

async function main(): Promise<void> {
  console.log(`Рабочая папка проверки: ${WORK} (все базы и файлы — только здесь)`);
  partPdfFormat();
  await partReceive();
  partDocuments();
  await partRaces();
  partLegal();
  partPage();
  partPresentation();
  partDisposition();
  await partUpgrade();
  await partBackup();

  console.log("\nЧасть Б: HTTP на next dev (своя база, свой порт, своя папка сборки)");
  ctx.db = initSite("c-site");
  console.log(`База сервера: ${ctx.db}`);
  await startServer(ctx.db);
  console.log(`Сервер: http://127.0.0.1:${port}`);
  try {
    await httpAccess();
    await httpUpload();
    const { id } = await httpDelivery();
    await httpVersions(id);
    await httpLegal();
    await httpPage();
    await httpFinish();
  } finally {
    stopServer();
  }
  // Сервер проверки остановлен (и освободил папку сборки) — теперь настоящий стенд в каждом варианте
  await sleep(3000);
  for (const variant of ["full", "empty", "no-rules", "no-bank"] as const) await standCheck(variant);
}

const workerArg = process.argv.find((a) => a.startsWith("--worker="));
if (workerArg) {
  const get = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3) ?? "";
  runWorker(workerArg.slice("--worker=".length), get("db"), JSON.parse(get("arg") || "{}")).then(() => process.exit(0));
} else {
  main()
    .catch((error) => {
      console.error(error);
      failures.push(String(error));
    })
    .finally(() => {
      stopServer();
      try {
        fs.rmSync(WORK, { recursive: true, force: true });
      } catch {
        // временная папка ОС уберёт сама
      }
      console.log(failures.length === 0 ? "\nВсё согласовано." : `\nПровалено: ${failures.length}\n${failures.map((f) => `  - ${f}`).join("\n")}`);
      process.exit(failures.length === 0 ? 0 : 1);
    });
}
