import "./guestsCheckEnv"; // ПЕРВЫМ: чистые модули тянут `@/lib/db` — путь базы во временную папку до любого импорта
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import PDFDocument from "pdfkit";
import { documentAdminNotes, documentSeeds } from "@/config/legal-documents.config";
import { handoffDocuments, legacyPdfRole } from "@/lib/db/documentsHandoff";
import {
  copyEditionToDraft,
  createCustomDocument,
  deleteCustomDocument,
  insertLegacyPdfEdition,
  getEdition,
  getSiteDocument,
  getSiteDocumentByRole,
  listEditions,
  listSiteDocuments,
  publishDocument,
  reorderSiteDocuments,
  restoreEdition,
  setDocumentHidden,
  updateDraft,
} from "@/lib/db/siteDocuments";
import { documentOutline, findBrackets, findBracketsInText, editionLabel, isBodyEmpty, missingFields, normalizeBody, resolveBody, resolvedText, safeDocumentHref, serializeBody, usedFields, type DocBody } from "@/lib/documentBody";
import { documentDomain, documentFieldValues, requestHoursLabel, timezoneLabel } from "@/lib/documentFieldValues";
import { DOCUMENT_FIELDS } from "@/lib/documentFields";
import { unsupportedPdfChars } from "@/lib/documentFont";
import { LegacyPdfTooLarge, extractPdfText, legacyTextBody } from "@/lib/documentLegacyPdf";
import { documentDownloadHref } from "@/lib/documentFile";
import { SYSTEM_DOCUMENTS, SYSTEM_DOCUMENT_ROLES, systemDocument, systemDocumentLinkLabel } from "@/lib/documentPaths";
import { plainTextToBlocks } from "@/lib/documentPaste";
import { documentPdfEtag, renderDocumentPdf } from "@/lib/documentPdf";
import { publishBlockText, publishBlocks } from "@/lib/documentPublish";
import { documentAdminNotesFor, roleSeedBody, seedBody, type SeedBlock } from "@/lib/documentSeeds";
import type { HotelContacts, LegalDetails } from "@/types";
import { findChrome, startUiSession } from "./restaurantUiDrive";
import { FRAGMENT_REPLACEMENTS, ROLE_ORDER, SLUG_ROLES, TEXT_REPLACEMENTS, migrateDocument, migrateNotice, type LegacyDocument } from "./documentsTextMap";

/**
 * Документы сайта: модель, перенос и откат, публикация и редакции, PDF, HTTP (/documents, /admin/legal, /api/admin/legal-documents).
 *
 *   npm run check:documents               # всё
 *   npm run check:documents -- --skip-http
 *
 * ВСЕ БАЗЫ И СЕРВЕР — ВО ВРЕМЕННОЙ ПАПКЕ ОС, рабочая база не открывается: пути задаёт scripts/guestsCheckEnv.ts первым импортом. Сервер —
 * `next dev` на свободном порту со своей папкой сборки `tmp/documents-check/next`.
 *
 * Не покрывает настоящую вставку из Word и работу редактора в браузере: их смотреть в браузере руками, `cleanPastedHtml` нужен DOMParser.
 */

const IS_WORKER = process.argv.some((a) => a.startsWith("--worker="));
const WORK = IS_WORKER ? os.tmpdir() : fs.mkdtempSync(path.join(os.tmpdir(), "panorama-documents-"));
const DIST_DIR = path.join("tmp", "documents-check", "next");
const BIN = path.join(process.cwd(), "node_modules", ".bin");
const SCHEMA = fs.readFileSync(path.join(process.cwd(), "lib/db/schema.sql"), "utf-8");
const FIXTURE = path.join(process.cwd(), "scripts", "fixtures", "legal-documents-2026-10-28.json");
const PDF_DIR = path.join(process.cwd(), "scripts", "presentation", "pdf");
const ADMIN = { email: "documents-check@example.com", password: randomBytes(12).toString("hex") };
const OPTIONS = { unsupportedChars: unsupportedPdfChars, today: "2026-11-02" };

const failures: string[] = [];
function check(name: string, ok: boolean, detail = ""): void {
  console.log(`  ${ok ? "✓" : "✗"} ${name}${ok || !detail ? "" : ` — ${detail}`}`);
  if (!ok) failures.push(detail ? `${name}: ${detail}` : name);
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const sha = (data: Buffer | string) => createHash("sha256").update(data).digest("hex");
const words = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim().split(/\s+/).filter(Boolean);

const LEGAL_COMPANY: LegalDetails = {
  form: "company",
  formShort: "ООО",
  formLabel: "Общество с ограниченной ответственностью",
  name: "«Проба»",
  inn: "1234567890",
  kpp: "123456789",
  ogrn: "1234567890123",
  legalAddress: "000000, Город, ул. Юридическая, 1",
};
const LEGAL_IP: LegalDetails = { form: "entrepreneur", formShort: "ИП", formLabel: "Индивидуальный предприниматель", name: "Иванов Иван", inn: "123456789012", ogrnip: "123456789012345" };
const CONTACTS = { phone: "+7 000 000-00-00", email: "hotel@example.com", telegram: null, whatsapp: null, address: { postalCode: "000001", city: "Город", street: "ул. Отельная, 2", district: "" } } as unknown as HotelContacts;

function env(dbPath: string, extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  return {
    ...process.env,
    DATABASE_PATH: dbPath,
    MEDIA_DIR: path.join(path.dirname(dbPath), "media"),
    ADMIN_EMAIL: ADMIN.email,
    ADMIN_PASSWORD: ADMIN.password,
    SESSION_SECRET: randomBytes(32).toString("base64"),
    ADMIN_EMAIL_TO: "documents-check@example.com",
    MAIL_PREVIEW_DIR: path.join(WORK, "mail"),
    SMTP_HOST: "smtp.documents-check.invalid",
    SMTP_USER: "documents-check",
    SMTP_PASS: "documents-check",
    BOOKING_MODE: "pending",
    PANORAMA_CHECK_DIST_DIR: DIST_DIR,
    ...extra,
  };
}

/** База настоящей инициализацией сайта: схема, услуги, администратор, все переходы */
function initSite(name: string): string {
  const dbPath = path.join(WORK, name, "data", "hotel.db");
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const run = spawnSync(path.join(BIN, "tsx"), ["scripts/ensure-admin.ts"], { env: env(dbPath), encoding: "utf-8" });
  if (run.status !== 0) throw new Error(`ensure-admin упал:\n${run.stdout}${run.stderr}`);
  return dbPath;
}

/** Новая база только со схемой: перенос запускается руками */
function openRaw(name: string): Database.Database {
  const file = path.join(WORK, `${name}.db`);
  const db = new Database(file, { timeout: 20_000 });
  db.pragma("journal_mode = WAL");
  db.exec(SCHEMA);
  return db;
}

function fillSources(db: Database.Database): void {
  db.prepare(
    `INSERT INTO legal_details (id, form, form_short, form_label, name, inn, kpp, ogrn, legal_address) VALUES (1, 'company', 'ООО', 'Общество', '«Проба»', '1234567890', '123456789', '1234567890123', 'ул. Юридическая, 1')`
  ).run();
  db.prepare(
    `INSERT INTO hotel_contacts (id, phone, email, address_postal_code, address_city, address_street) VALUES (1, '+7 000 000-00-00', 'hotel@example.com', '000001', 'Город', 'ул. Отельная, 2')`
  ).run();
}

function insertLegacy(db: Database.Database, input: { id: string; title: string; content: Buffer; purpose?: string | null }): void {
  db.prepare("INSERT INTO documents (id, title, content, bytes, sha256, is_published, sort_order, purpose) VALUES (?, ?, ?, ?, ?, 1, 0, ?)").run(input.id, input.title, input.content, input.content.length, sha(input.content), input.purpose ?? null);
}

function text(value: string): DocBody {
  return normalizeBody({ type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: value }] }] }) as DocBody;
}

const fingerprint = (db: Database.Database, tables: string[]) => sha(JSON.stringify(tables.map((table) => db.prepare(`SELECT * FROM ${table} ORDER BY 1`).all())));
const DOC_TABLES = ["site_documents", "document_editions", "document_legacy_files", "legacy_handoff"];

// ── Чистые модули ──────────────────────────────────────────────────────────────────────────

function partBody(): void {
  console.log("\nТекст документа: закрытый состав");
  const dirty = normalizeBody({
    type: "doc",
    content: [
      { type: "heading", attrs: { level: 1, style: "color:red" }, content: [{ type: "text", text: "H1" }] },
      { type: "heading", attrs: { level: 5 }, content: [{ type: "text", text: "H5" }] },
      { type: "paragraph", attrs: { align: "center" }, content: [{ type: "text", text: "a", marks: [{ type: "italic" }, { type: "bold" }, { type: "textStyle", attrs: { color: "red" } }] }, { type: "text", text: "b", marks: [{ type: "bold" }] }] },
      { type: "image", attrs: { src: "x.png" } },
      { type: "table", content: [{ type: "tableRow", content: [{ type: "tableCell", content: [{ type: "paragraph", content: [{ type: "text", text: "ячейка" }] }] }] }] },
      { type: "blockquote", content: [{ type: "paragraph", content: [{ type: "text", text: "цитата" }] }] },
      { type: "orderedList", content: [{ type: "listItem", content: [{ type: "paragraph", content: [{ type: "text", text: "один" }] }, { type: "bulletList", content: [{ type: "listItem", content: [{ type: "paragraph", content: [{ type: "text", text: "вложен" }] }] }] }] }] },
      { type: "paragraph", content: [{ type: "text", text: "плохая", marks: [{ type: "link", attrs: { href: "javascript:alert(1)", target: "_blank" } }] }, { type: "field", attrs: { key: "нет_такого" } }, { type: "field", attrs: { key: "inn", extra: 1 } }] },
      { type: "paragraph", content: [{ type: "text", text: "   " }] },
      { type: "paragraph" },
    ],
  }) as DocBody;
  const json = JSON.stringify(dirty);
  check("чужие узлы и метки отброшены, их текст остался", !/image|italic|textStyle|table|blockquote|orderedList|style|align|extra|target/.test(json) && ["ячейка", "цитата", "один", "вложен"].every((word) => json.includes(word)), json);
  check("уровни заголовков приведены к 2 и 3", dirty.content[0].type === "heading" && dirty.content[0].attrs.level === 2 && dirty.content[1].type === "heading" && dirty.content[1].attrs.level === 3);
  check("смежный жирный текст склеен", /"text":"ab","marks":\[\{"type":"bold"\}\]/.test(json), json);
  check("ссылка javascript: снята, текст остался; неизвестное поле отброшено, известное осталось", !json.includes("javascript") && json.includes("плохая") && !json.includes("нет_такого") && usedFields(dirty).join() === "inn");
  check("редкие пробелы становятся обычными: в шрифте PDF их нет", (() => { const t = JSON.stringify(normalizeBody({ type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: `10${String.fromCharCode(0x202f)}000${String.fromCharCode(0x2003)}р${String.fromCharCode(0xa0)}о` }] }] })); return t.includes("10 000 р о"); })());
  check("сверхглубокое тело — не документ, без падения", (() => { let node: Record<string, unknown> = { type: "paragraph" }; for (let i = 0; i < 20000; i++) node = { type: "blockquote", content: [node] }; return normalizeBody({ type: "doc", content: [node] }) === null; })());
  check("пустые абзацы не сохраняются", !dirty.content.some((block) => block.type === "paragraph" && !block.content?.length));
  check("не документ — null", normalizeBody({ type: "paragraph" }) === null && normalizeBody("x") === null && normalizeBody(null) === null);
  check("повторная проверка ничего не меняет", JSON.stringify(normalizeBody(dirty)) === json);
  for (const [href, ok] of [["https://example.com/a?b=1", true], ["mailto:a@example.com", true], ["tel:+70000000000", true], ["/guests#documents", true], ["//evil.example", false], ["/\\evil.example", false], ["/\\/evil.example", false], ["javascript:alert(1)", false], ["data:text/html,x", false], ["ftp://x", false], ["https://a b", false], ["", false]] as const) {
    check(`ссылка ${href || "(пусто)"} — ${ok ? "можно" : "нельзя"}`, (safeDocumentHref(href) !== null) === ok);
  }

  const sample = normalizeBody({ type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "ИНН " }, { type: "field", attrs: { key: "inn" }, marks: [{ type: "bold" }] }, { type: "text", text: " [заглушка] и [ещё]" }] }] }) as DocBody;
  check("скобки находятся", findBrackets(sample).join() === "[заглушка],[ещё]");
  check("значение поля подставляется, пустое не оставляет следа", resolvedText(resolveBody(sample, { inn: "123" })).startsWith("ИНН 123 ") && resolvedText(resolveBody(sample, {})).startsWith("ИНН  "));
  check("незаполненное поле считается", missingFields(sample, {}).join() === "inn" && missingFields(sample, { inn: " " }).join() === "inn" && missingFields(sample, { inn: "1" }).length === 0);
  check("пустой текст", isBodyEmpty(normalizeBody({ type: "doc", content: [{ type: "paragraph" }] }) as DocBody));
  check("«Редакция от …»", editionLabel("2026-10-28") === "Редакция от 28 октября 2026 года", editionLabel("2026-10-28"));
}

function partFields(): void {
  console.log("\nПоля-подстановки");
  check("в списке 18 полей, ключи уникальны", DOCUMENT_FIELDS.length === 18 && new Set(DOCUMENT_FIELDS.map((f) => f.key)).size === 18);
  const BOOKING = { maxRooms: 5, processingWindow: { start: "09:00", end: "21:00" }, timezone: "Europe/Moscow", responseHours: 2, checkIn: "с 14:00", checkOut: "до 12:00", linkExtraDays: 14 };
  const company = documentFieldValues({ legal: LEGAL_COMPANY, contacts: CONTACTS, domain: "site.example", hotelName: "Отель", booking: BOOKING });
  check("значения из настроек: лимит, часы, пояс, срок ответа, заезд, выезд, ссылка", company.max_rooms === "5 номеров" && company.request_hours === "с 09:00 до 21:00" && company.timezone === "по московскому времени" && company.response_time === "2 часа" && company.check_in === "с 14:00" && company.check_out === "до 12:00" && company.guest_link_days === "14 дней", JSON.stringify(company));
  const other = (booking: Partial<typeof BOOKING>) => documentFieldValues({ legal: null, contacts: null, domain: "", hotelName: "Отель", booking: { ...BOOKING, ...booking } });
  check("значение поля — счётная форма: 1 номер, 2 номера, 5, 11, 21, 22", [1, 2, 5, 11, 21, 22].map((maxRooms) => other({ maxRooms }).max_rooms).join() === "1 номер,2 номера,5 номеров,11 номеров,21 номер,22 номера");
  check("срок ответа и срок ссылки: 1, 2, 5, 12, 21", [1, 2, 5, 12, 21].map((responseHours) => other({ responseHours }).response_time).join() === "1 час,2 часа,5 часов,12 часов,21 час" && [1, 2, 5, 12, 21].map((linkExtraDays) => other({ linkExtraDays }).guest_link_days).join() === "1 день,2 дня,5 дней,12 дней,21 день");
  const inPhrase = (before: string, key: "max_rooms" | "response_time" | "guest_link_days", value: string) =>
    resolvedText(resolveBody({ type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: before }, { type: "field", attrs: { key } }] }] }, { [key]: value }));
  check("после «до» и других слов с родительным падежом — родительный", inPhrase("Можно выбрать до ", "max_rooms", "1 номер") === "Можно выбрать до 1 номера" && inPhrase("Можно выбрать до ", "max_rooms", "3 номера") === "Можно выбрать до 3 номеров" && inPhrase("Можно выбрать до ", "max_rooms", "21 номер") === "Можно выбрать до 21 номера" && inPhrase("Ответим в течение ", "response_time", "2 часа") === "Ответим в течение 2 часов" && inPhrase("До истечения ", "guest_link_days", "2 дня") === "До истечения 2 дней" && inPhrase("не более ", "max_rooms", "2 номера") === "не более 2 номеров");
  check("в остальных фразах — счётная форма: «+ 1 день», «срок: 2 часа», «за 2 часа», начало строки", inPhrase("до выезда + ", "guest_link_days", "1 день") === "до выезда + 1 день" && inPhrase("Срок: ", "response_time", "2 часа") === "Срок: 2 часа" && inPhrase("за ", "response_time", "2 часа") === "за 2 часа" && inPhrase("", "response_time", "2 часа") === "2 часа");
  check("юридические обороты: по истечении, в пределах, на протяжении, для, без", ["по истечении ", "в пределах ", "на протяжении ", "для ", "без "].every((before) => inPhrase(before, "response_time", "2 часа") === `${before}2 часов`));
  check("слово, оканчивающееся на «до», родительного не требует", inPhrase("Кредо ", "max_rooms", "2 номера") === "Кредо 2 номера" && inPhrase("Всего ", "max_rooms", "2 номера") === "Всего 2 номера");
  check("старый снимок редакции в родительном падеже читается правильно", inPhrase("до ", "max_rooms", "1 номера") === "до 1 номера" && inPhrase("Срок: ", "response_time", "2 часов") === "Срок: 2 часа" && inPhrase("+ ", "guest_link_days", "1 дня") === "+ 1 день");
  check("поле без числа не склоняется", resolvedText(resolveBody({ type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "до " }, { type: "field", attrs: { key: "check_out" } }] }] }, { check_out: "12:00" })) === "до 12:00");
  const outline = documentOutline(resolveBody({ type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "Вступление" }] }, { type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "Первый" }] }, { type: "heading", attrs: { level: 3 }, content: [{ type: "text", text: "Подраздел" }] }, { type: "heading", attrs: { level: 2 }, content: [{ type: "field", attrs: { key: "inn" } }] }, { type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "Второй" }] }] }, {}));
  check("оглавление: заголовки по порядку, уровни, блок, заголовок без текста пропущен", JSON.stringify(outline) === JSON.stringify([{ blockIndex: 1, id: "section-1", title: "Первый", level: 2 }, { blockIndex: 2, id: "section-2", title: "Подраздел", level: 3 }, { blockIndex: 4, id: "section-3", title: "Второй", level: 2 }]), JSON.stringify(outline));
  check("подпись у галочки: название из модели со строчной буквы", systemDocumentLinkLabel("booking_terms") === "условия бронирования, оплаты и отмены" && systemDocumentLinkLabel("consent") === "согласие на обработку персональных данных");
  check("окно разбора заявок: круглосуточно и обычное", requestHoursLabel({ start: "00:00", end: "24:00" }) === "круглосуточно" && requestHoursLabel({ start: "00:00", end: "23:59" }) === "круглосуточно" && requestHoursLabel({ start: "10:00", end: "18:00" }) === "с 10:00 до 18:00");
  check("часовой пояс: российский словом, другой смещением, неверный пусто", timezoneLabel("Asia/Yekaterinburg") === "по екатеринбургскому времени" && timezoneLabel("Asia/Dubai") === "по времени UTC+4" && timezoneLabel("Нет/Такого") === "", timezoneLabel("Asia/Dubai"));
  check("ООО: все значения", company.name === "«Проба»" && company.form === "ООО" && company.inn === "1234567890" && company.kpp === "123456789" && company.state_number === "ОГРН 1234567890123" && company.legal_address.includes("Юридическая") && company.email === "hotel@example.com" && company.phone.startsWith("+7") && company.domain === "site.example" && company.hotel_name === "Отель" && company.hotel_address === "000001, Город, ул. Отельная, 2", JSON.stringify(company));
  const ip = documentFieldValues({ legal: LEGAL_IP, contacts: CONTACTS, domain: "", hotelName: "Отель", booking: BOOKING });
  check("ИП: КПП пуст, ОГРНИП с подписью, юридического адреса нет, домен пуст", ip.kpp === "" && ip.state_number === "ОГРНИП 123456789012345" && ip.legal_address === "" && ip.domain === "");
  const none = documentFieldValues({ legal: null, contacts: null, domain: "", hotelName: "Отель", booking: BOOKING });
  check("без реквизитов и контактов пусты их поля; название отеля и настройки на месте", (["name", "form", "inn", "kpp", "state_number", "legal_address", "email", "phone", "domain", "hotel_address"] as const).every((key) => none[key] === "") && none.hotel_name === "Отель" && none.check_in !== "");
  check("домен: из PUBLIC_SITE_URL", documentDomain("https://real.example/path", "fallback.example") === "real.example");
  check("домен: переменная пуста — запасное значение", documentDomain(undefined, "fallback.example") === "fallback.example" && documentDomain("  ", "fallback.example") === "fallback.example");
  check("домен: не адрес — запасное значение", documentDomain("не адрес", "fallback.example") === "fallback.example" && documentDomain("ftp://x.example", "fallback.example") === "fallback.example");
}

function partSeeds(): void {
  console.log("\nДемо-тексты: без потери текста");
  const legacy = JSON.parse(fs.readFileSync(FIXTURE, "utf-8")) as LegacyDocument[];
  check("в образце 5 прежних документов", legacy.length === 5);
  const used = new Set<string>();
  for (const doc of legacy) {
    const role = SLUG_ROLES[doc.slug] as keyof typeof documentSeeds;
    const expected = migrateDocument(doc, used) as SeedBlock[];
    const actual = documentSeeds[role].blocks;
    check(`${role}: совпадает с прежним текстом после утверждённых замен`, JSON.stringify(expected) === JSON.stringify(actual), `блоков ${expected.length}/${actual.length}`);
    check(`${role}: заметка о статусе сохранена`, documentSeeds[role].notice === migrateNotice(doc.slug, doc.notice));
  }
  const replacements = [...TEXT_REPLACEMENTS.map(([from]) => from), ...FRAGMENT_REPLACEMENTS.map(([from]) => from)];
  check("все утверждённые замены применены (список не устарел)", replacements.every((from) => used.has(from)), replacements.filter((from) => !used.has(from)).join(" | "));
  check("пять ролей в порядке задания", ROLE_ORDER.join() === SYSTEM_DOCUMENT_ROLES.join() && SYSTEM_DOCUMENTS.map((d) => d.title).join(" | ") === "Политика обработки персональных данных | Согласие на обработку персональных данных | Условия бронирования, оплаты и отмены | Правила проживания | Файлы cookie и внешние сервисы");
  const allValues = Object.fromEntries(DOCUMENT_FIELDS.map((f) => [f.key, "значение"]));
  for (const role of SYSTEM_DOCUMENT_ROLES) {
    const body = roleSeedBody(role);
    const shown = resolvedText(resolveBody(body, allValues));
    check(`${role}: гость не видит служебных указаний отелю`, !/До публикации|Перед публикацией|До применения заполнить|По аудиту|Служебный аудит|Предлагаемая подпись|не показывать|Определить |действительного отеля|production/.test(shown), /(До публикации|Перед публикацией|По аудиту|Служебный аудит|Предлагаемая подпись|не показывать|Определить |действительного отеля|production)[^.]*/.exec(shown)?.[0]);
    check(`${role}: вшитых значений из настроек нет`, !/\b(09:00|21:00|14:00|пяти номеров|четырнадцати|14 дней|московскому)/.test(resolvedText(resolveBody(body, {}))), /(09:00|21:00|14:00|пяти номеров|четырнадцати|14 дней|московскому)[^.]*/.exec(resolvedText(resolveBody(body, {})))?.[0]);
    check(`${role}: есть заметка в админке`, documentAdminNotes[role].length > 0);
    check(`${role}: нет скобок и токенов, символы есть в шрифте, название отеля — полем`, findBrackets(body).length === 0 && !/[{}]/.test(shown) && !/Панорам/i.test(shown) && unsupportedPdfChars(shown).length === 0, unsupportedPdfChars(shown).join(" "));
  }
  check("поля в текстах: и реквизиты, и контакты", usedFields(roleSeedBody("privacy")).includes("inn") && usedFields(roleSeedBody("booking_terms")).includes("hotel_address"));
  let thrown = false;
  try {
    seedBody([{ kind: "p", text: "{{нет}}" }]);
  } catch {
    thrown = true;
  }
  check("неизвестное поле в демо-тексте — ошибка", thrown);
}

function partPaste(): void {
  console.log("\nТекст из PDF и простых программ");
  const blocks = plainTextToBlocks("Первая строка абзаца\nпродолжение абзаца.\nНовый абзац с большой буквы.\n\n1. Заголовок раздела\n1.1. Пункт первый,\nего продолжение.\n• Маркер один\nпродолжение маркера\n- Маркер два\n\nКонец.");
  const json = JSON.stringify(blocks);
  check("строки склеены в абзац", json.includes("Первая строка абзаца продолжение абзаца."), json);
  check("предложение с большой буквы после точки — новый абзац", json.includes('"text":"Новый абзац с большой буквы."'), json);
  check("короткая нумерованная строка — заголовок", blocks.some((b) => b.type === "heading" && b.content?.[0].type === "text" && b.content[0].text === "1. Заголовок раздела"), json);
  check("пункт с номером — абзац со своим номером", json.includes("1.1. Пункт первый, его продолжение."), json);
  check("маркеры — список без значка", blocks.some((b) => b.type === "bulletList" && b.content.length === 2) && json.includes("Маркер один продолжение маркера") && !json.includes("•"), json);
  check("пустой текст — ничего", plainTextToBlocks(" \n\n ").length === 0);
  check("список фамилий не склеивается", plainTextToBlocks("Иванов\nПетров\nСидоров").length === 3);
  check("тире посреди абзаца — продолжение фразы, а не пункт", (() => { const b = plainTextToBlocks("стоимость 100,\n— 200 рублей"); return b.length === 1 && b[0].type === "paragraph" && JSON.stringify(b).includes("стоимость 100, — 200 рублей"); })(), JSON.stringify(plainTextToBlocks("стоимость 100,\n— 200 рублей")));
}

async function partPdf(): Promise<void> {
  console.log("\nPDF: собирается, кириллица читается, совпадает со страницей");
  const values = { ...Object.fromEntries(DOCUMENT_FIELDS.map((f) => [f.key, "ЗначениеПоля"])), inn: "1234567890" };
  for (const role of SYSTEM_DOCUMENT_ROLES) {
    const blocks = resolveBody(roleSeedBody(role), values);
    const input = { title: systemDocument(role).title, editionLine: "Редакция от 28 октября 2026 года", demo: null, blocks, domain: "site.example" };
    const pdf = await renderDocumentPdf(input);
    const extracted = words(await extractPdfText(pdf));
    const expected = words(`${input.title}\n${input.editionLine}\n${resolvedText(blocks)}`);
    const have = new Set(extracted);
    const lost = expected.filter((word) => !have.has(word));
    check(`${role}: начинается как PDF, все слова страницы читаются (${expected.length} слов)`, pdf.subarray(0, 5).toString() === "%PDF-" && lost.length === 0 && /[а-яё]/.test(extracted.join(" ")), lost.slice(0, 10).join(" "));
    // Порядок слов: PDF не перемешал абзацы. Служебные номера страниц идут отдельно, поэтому сравнивается подпоследовательность
    let cursor = 0;
    for (const word of extracted) if (word === expected[cursor]) cursor += 1;
    check(`${role}: порядок текста как на странице`, cursor === expected.length, `дошли до ${cursor} из ${expected.length}: ${expected[cursor]}`);
  }
  const long = { title: "Очень длинное название документа ".repeat(4).trim(), editionLine: "Редакция от 1 января 2027 года", demo: { plaque: "Проект документа · демонстрационный образец", notice: "Заметка" }, domain: "site.example", blocks: resolveBody(normalizeBody({ type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: `${"Слово ".repeat(4000)} ДлинноеСловоБезПробелов${"Я".repeat(300)}` }, { type: "text", text: "ссылка", marks: [{ type: "link", attrs: { href: "/guests" } }, { type: "bold" }] }] }, { type: "bulletList", content: Array.from({ length: 60 }, (_, i) => ({ type: "listItem", content: [{ type: "paragraph", content: [{ type: "text", text: `Пункт ${i}` }] }] })) }] }) as DocBody, {}) };
  const longPdf = await renderDocumentPdf(long);
  const longText = await extractPdfText(longPdf);
  check("длинное название, много страниц, длинное слово: собирается, плашка и номера страниц есть", longText.includes("Проект документа") && /Стр\. 2 из \d+/.test(longText) && longText.includes("Пункт 59"), longText.slice(0, 200));
  check("в PDF нет лишних пустых страниц из-за номеров", !/Стр\. 1 из 1\b/.test(longText));
  check("ETag зависит от текста и значений, но не от времени", documentPdfEtag(long) === documentPdfEtag({ ...long }) && documentPdfEtag(long) !== documentPdfEtag({ ...long, editionLine: "другая" }));
  check("символ вне шрифта находится", unsupportedPdfChars("Текст 😀 漢").length === 2 && unsupportedPdfChars("Текст № « » — ₽ ё").length === 0, unsupportedPdfChars("Текст 😀 漢").join(" "));
}

// ── Перенос и откат ────────────────────────────────────────────────────────────────────────

function partHandoff(): void {
  console.log("\nПеренос: новая база");
  const db = openRaw("handoff-new");
  fillSources(db);
  handoffDocuments(db, { demo: true });
  const docs = listSiteDocuments(db);
  check("пять системных в порядке задания", docs.map((d) => d.role).join() === SYSTEM_DOCUMENT_ROLES.join());
  check("названия и адреса закреплены", docs.every((d) => d.title === systemDocument(d.role as never).title && d.slug === systemDocument(d.role as never).slug));
  check("демо: действующая редакция от 28 октября со снимком значений", docs.every((d) => {
    const edition = getEdition(db, d.currentEditionId as number);
    return edition?.origin === "seed" && edition.effectiveDate === "2026-10-28" && usedFields(edition.body).every((key) => edition.fieldValues[key]?.trim());
  }));
  const before = fingerprint(db, DOC_TABLES);
  handoffDocuments(db, { demo: true });
  check("повтор ничего не пишет", fingerprint(db, DOC_TABLES) === before);
  db.close();

  console.log("\nПеренос: вне демо-режима демо-текст на сайт не попадает");
  const real = openRaw("handoff-real");
  fillSources(real);
  handoffDocuments(real, { demo: false });
  const realDocs = listSiteDocuments(real);
  check("редакций нет, текст только в черновике", realDocs.every((d) => d.currentEditionId === null && !isBodyEmpty(d.body)) && (real.prepare("SELECT COUNT(*) FROM document_editions").pluck().get() as number) === 0);

  const realPrivacy = getSiteDocumentByRole(real, "privacy") as { id: string; revision: number };
  insertLegacyPdfEdition(real, { documentId: realPrivacy.id, title: "Политика", body: text("Текст клиента из PDF"), effectiveDate: "2026-10-01", publishedAt: "2026-10-01 10:00:00.000" });
  check("реальный отель: текст своего PDF заменяет нетронутый демо-текст в черновике", serializeBody((getSiteDocumentByRole(real, "privacy") as { body: DocBody }).body).includes("Текст клиента из PDF"));
  const legacyEdition = listEditions(real, realPrivacy.id)[0];
  const realRestored = restoreEdition(real, realPrivacy.id, (getSiteDocument(real, realPrivacy.id) as { revision: number }).revision, legacyEdition.id, OPTIONS);
  check("реальный отель: возврат не оставляет демо-текст в черновике", realRestored.ok && serializeBody(realRestored.document.body).includes("Текст клиента из PDF"));
  real.close();

  console.log("\nПеренос: отель без реквизитов");
  const bare = openRaw("handoff-bare");
  handoffDocuments(bare, { demo: true });
  const bareDocs = listSiteDocuments(bare);
  const privacy = bareDocs.find((d) => d.role === "privacy");
  const cookies = bareDocs.find((d) => d.role === "cookies");
  check("документ с незаполненными полями не опубликован, без полей — опубликован", privacy?.currentEditionId === null && (cookies?.currentEditionId ?? null) !== null);
  bare.close();

  console.log("\nПеренос: отказ не оставляет следов");
  const fail = openRaw("handoff-fail");
  fillSources(fail);
  let thrown = false;
  try {
    handoffDocuments(fail, { demo: true, failAfterSeed: true });
  } catch {
    thrown = true;
  }
  check("сбой посреди: ни документов, ни метки", thrown && listSiteDocuments(fail).length === 0 && !fail.prepare("SELECT 1 FROM legacy_handoff WHERE key = 'site_documents'").get());
  handoffDocuments(fail, { demo: true });
  check("следующее открытие переносит", listSiteDocuments(fail).length === 5);
  fail.close();

  console.log("\nПеренос: правки владельца и удалённое не возвращаются");
  const owned = openRaw("handoff-owned");
  fillSources(owned);
  handoffDocuments(owned, { demo: true });
  const rules = getSiteDocumentByRole(owned, "stay_rules");
  updateDraft(owned, rules?.id as string, rules?.revision as number, { body: text("Правка владельца") });
  handoffDocuments(owned, { demo: true });
  check("черновик владельца не перезаписан", serializeBody(getSiteDocumentByRole(owned, "stay_rules")?.body as DocBody).includes("Правка владельца"));
  owned.close();
}

function partLegacy(): void {
  console.log("\nСтарые PDF: соответствие и откат");
  check("соответствие названий и назначения", legacyPdfRole({ title: "Правила", purpose: "stay_rules" }) === "stay_rules" && legacyPdfRole({ title: "  Политика   конфиденциальности ", purpose: null }) === "privacy" && legacyPdfRole({ title: "Условия бронирования, оплаты и отмены", purpose: null }) === "booking_terms" && legacyPdfRole({ title: "Согласие на обработку персональных данных", purpose: null }) === "consent" && legacyPdfRole({ title: "Прейскурант", purpose: null }) === null);

  const db = openRaw("legacy");
  fillSources(db);
  const pdfA = fs.readFileSync(path.join(PDF_DIR, "pravila-prozhivaniya.pdf"));
  const pdfB = fs.readFileSync(path.join(PDF_DIR, "politika-konfidencialnosti.pdf"));
  insertLegacy(db, { id: "a".repeat(24), title: "Правила проживания", content: pdfA, purpose: "stay_rules" });
  insertLegacy(db, { id: "b".repeat(24), title: "Политика конфиденциальности", content: pdfB });
  insertLegacy(db, { id: "c".repeat(24), title: "Прейскурант", content: pdfB });
  const legacyBefore = fingerprint(db, ["documents"]);
  handoffDocuments(db, { demo: true });
  const files = db.prepare("SELECT * FROM document_legacy_files ORDER BY legacy_document_id").all() as { legacy_document_id: string; document_id: string | null; status: string }[];
  const custom = listSiteDocuments(db).find((d) => d.role === null);
  check("три файла к переносу: два к системным, один к своему документу", files.length === 3 && files.every((f) => f.status === "pending") && files[0].document_id === getSiteDocumentByRole(db, "stay_rules")?.id && files[1].document_id === getSiteDocumentByRole(db, "privacy")?.id && files[2].document_id === custom?.id && custom?.title === "Прейскурант");
  check("свой документ из PDF — черновик, на сайте его нет", custom?.currentEditionId === null);
  check("таблица documents не изменилась побайтово", fingerprint(db, ["documents"]) === legacyBefore);
  check("запомнено, что файл был на сайте", files.every((f) => (f as unknown as { was_published: number }).was_published === 1));

  console.log("\nОткат: запросы прежнего кода на обновлённой базе");
  const oldList = db.prepare("SELECT id, title, bytes, sha256, is_published, sort_order, purpose, revision, updated_at FROM documents WHERE is_published = 1 ORDER BY sort_order, created_at, id").all();
  const oldFile = db.prepare("SELECT content, sha256, bytes, title FROM documents WHERE id = ? AND is_published = 1").get("a".repeat(24)) as { content: Buffer };
  check("прежний список и выдача файла работают, файл тот же", oldList.length === 3 && oldFile.content.equals(pdfA));
  // Что мог сделать прежний код за время отката: загрузить новый файл, заменить, удалить
  const newPdf = fs.readFileSync(path.join(PDF_DIR, "usloviya-bronirovaniya.pdf"));
  insertLegacy(db, { id: "d".repeat(24), title: "Условия бронирования, оплаты и отмены", content: newPdf });
  db.prepare("UPDATE documents SET content = ?, bytes = ?, sha256 = ?, revision = revision + 1 WHERE id = ?").run(pdfB, pdfB.length, sha(pdfB), "a".repeat(24));
  db.prepare("DELETE FROM documents WHERE id = ?").run("b".repeat(24));
  db.prepare("UPDATE document_legacy_files SET status = 'extracted' WHERE legacy_document_id <> ?").run("a".repeat(24));
  const editionsBefore = db.prepare("SELECT COUNT(*) FROM document_editions").pluck().get();
  handoffDocuments(db, { demo: true });
  const after = db.prepare("SELECT legacy_document_id AS id, status, document_id AS doc FROM document_legacy_files ORDER BY id").all() as { id: string; status: string; doc: string | null }[];
  check("повторная выкладка: загруженный во время отката замечен и отнесён к системному", after.find((f) => f.id === "d".repeat(24))?.doc === getSiteDocumentByRole(db, "booking_terms")?.id);
  check("повторная выкладка: заменённый снова к разбору", after.find((f) => f.id === "a".repeat(24))?.status === "pending");
  check("повторная выкладка: действующие редакции и черновики не тронуты", db.prepare("SELECT COUNT(*) FROM document_editions").pluck().get() === editionsBefore);
  check("удалённый прежним кодом файл ничего не ломает", after.some((f) => f.id === "b".repeat(24)));

  // Удалённый владельцем свой документ из PDF не возвращается
  const customNow = listSiteDocuments(db).find((d) => d.role === null) as { id: string; revision: number };
  check("удаление своего документа из PDF", deleteCustomDocument(db, customNow.id, customNow.revision).ok);
  handoffDocuments(db, { demo: true });
  check("удалённый не возвращается при следующем открытии", !listSiteDocuments(db).some((d) => d.role === null) && (db.prepare("SELECT document_id FROM document_legacy_files WHERE legacy_document_id = ?").pluck().get("c".repeat(24)) as string | null) === null);
  db.close();
}

async function partExtract(): Promise<void> {
  console.log("\nСтарые PDF: текст переносится без потери");
  const manifest = JSON.parse(fs.readFileSync(path.join(PDF_DIR, "manifest.json"), "utf-8")) as { documents: { file: string; text: string }[] };
  for (const entry of manifest.documents) {
    const extracted = await extractPdfText(fs.readFileSync(path.join(PDF_DIR, entry.file)));
    const body = legacyTextBody(extracted);
    const shown = new Set(words(resolvedText(resolveBody(body ?? { type: "doc", content: [] }, {}))));
    const lost = words(entry.text).filter((word) => !shown.has(word));
    check(`${entry.file}: все слова образца в тексте документа`, body !== null && lost.length === 0, lost.slice(0, 10).join(" "));
    check(`${entry.file}: нормальная структура (заголовки разделов, абзацы склеены)`, body !== null && body.content.some((b) => b.type === "heading") && body.content.length < 40, String(body?.content.length));
  }
  const scan = await new Promise<Buffer>((resolve) => {
    const doc = new PDFDocument();
    const chunks: Buffer[] = [];
    doc.on("data", (c: Buffer) => chunks.push(c));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.rect(10, 10, 100, 100).fill("#000");
    doc.end();
  });
  check("PDF без текста (скан) — null, остаётся исходный файл", legacyTextBody(await extractPdfText(scan)) === null);
  const manyPages = await new Promise<Buffer>((resolve) => {
    const doc = new PDFDocument();
    const chunks: Buffer[] = [];
    doc.on("data", (c: Buffer) => chunks.push(c));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    for (let i = 0; i < 205; i++) doc.addPage();
    doc.end();
  });
  let tooLarge = false;
  try {
    await extractPdfText(manyPages);
  } catch (error) {
    tooLarge = error instanceof LegacyPdfTooLarge;
  }
  check("PDF больше предела страниц не разбирается в процессе сайта", tooLarge);
}

// ── Запись ─────────────────────────────────────────────────────────────────────────────────

function partWrites(): void {
  console.log("\nЧерновик и публикация");
  const db = openRaw("writes");
  fillSources(db);
  handoffDocuments(db, { demo: true });
  const rulesId = (getSiteDocumentByRole(db, "stay_rules") as { id: string }).id;
  const rev = () => (getSiteDocument(db, rulesId) as { revision: number }).revision;
  const currentId = () => (getSiteDocument(db, rulesId) as { currentEditionId: number }).currentEditionId;
  const seedEdition = currentId();

  const savedBody = text("Новый текст правил");
  const draft = updateDraft(db, rulesId, rev(), { body: savedBody, summary: "Коротко" });
  check("черновик сохранён, сайт не изменился", draft.ok && currentId() === seedEdition);
  const sameRev = rev();
  check("то же самое ещё раз — версия не растёт", updateDraft(db, rulesId, sameRev, { body: savedBody, summary: "Коротко" }).ok && rev() === sameRev);
  check("устаревшая вкладка — stale, ничего не записано", (() => { const r = updateDraft(db, rulesId, sameRev - 1, { body: text("Чужое") }); return !r.ok && r.error === "stale" && serializeBody((getSiteDocument(db, rulesId) as { body: DocBody }).body) === serializeBody(savedBody); })());
  check("системный документ названия не меняет", updateDraft(db, rulesId, rev(), { title: "Другое" }).ok && getSiteDocument(db, rulesId)?.title === "Правила проживания");
  const staleP = publishDocument(db, rulesId, rev() - 1, OPTIONS);
  check("публикация с устаревшей версией — stale", !staleP.ok && staleP.error === "stale" && currentId() === seedEdition);

  const published = publishDocument(db, rulesId, rev(), OPTIONS);
  check("публикация: новая редакция с датой отеля", published.ok && published.edition.origin === "published" && published.edition.effectiveDate === "2026-11-02" && published.edition.summary === "Коротко" && currentId() === published.edition.id);
  const again = publishDocument(db, rulesId, rev(), OPTIONS);
  check("без изменений новой редакции нет", !again.ok && again.error === "no_changes");

  console.log("\nБлоки публикации");
  const blocked = (body: DocBody) => {
    const save = updateDraft(db, rulesId, rev(), { body });
    if (!save.ok) throw new Error(save.error);
    const result = publishDocument(db, rulesId, rev(), OPTIONS);
    return !result.ok && result.error === "publish_blocked" ? result.blocks : [];
  };
  const edBefore = db.prepare("SELECT COUNT(*) FROM document_editions").pluck().get();
  check("пустой текст", blocked(normalizeBody({ type: "doc", content: [] }) as DocBody).some((b) => b.code === "empty_body"));
  check("заглушка в скобках", blocked(text("Срок [указать]")).some((b) => b.code === "brackets"));
  check("символ вне шрифта", blocked(text("Текст 😀")).some((b) => b.code === "unsupported_chars"));
  db.prepare("UPDATE legal_details SET kpp = NULL").run();
  const withKpp = normalizeBody({ type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "КПП " }, { type: "field", attrs: { key: "kpp" } }, { type: "text", text: " [x] 😀" }] }] }) as DocBody;
  const many = blocked(withKpp);
  check("незаполненное поле и всё остальное сообщается разом", many.map((b) => b.code).sort().join() === "brackets,missing_fields,unsupported_chars", many.map((b) => b.code).join());
  const kppText = many.map(publishBlockText).find((t) => t.startsWith("Не заполнено"));
  check("текст блока называет поле", kppText === "Не заполнено: КПП.", kppText);
  check("ни один отказ не создал редакцию и не сменил действующую", db.prepare("SELECT COUNT(*) FROM document_editions").pluck().get() === edBefore && currentId() === (published.ok ? published.edition.id : 0));
  db.prepare("UPDATE legal_details SET kpp = '123456789'").run();
  check("заполнили поле, убрали остальное — публикуется со снимком значения", (() => {
    const body = normalizeBody({ type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "КПП " }, { type: "field", attrs: { key: "kpp" } }] }] }) as DocBody;
    updateDraft(db, rulesId, rev(), { body });
    const r = publishDocument(db, rulesId, rev(), OPTIONS);
    return r.ok && r.edition.fieldValues.kpp === "123456789";
  })());
  check("скобка в названии, «Кратко» и незакрытая скобка тоже блокируют", publishBlocks({ title: "[Название]", summary: "Кратко [x", body: text("Текст"), values: {}, unsupportedChars: unsupportedPdfChars }).some((b) => b.code === "brackets" && b.samples.length === 2));
  check("редкий пробел в проверке шрифта не считается пробелом", unsupportedPdfChars(`а${String.fromCharCode(0x2003)}б`).length === 1);
  check("своя функция подсказки совпадает с записью", publishBlocks({ title: "", summary: "", body: normalizeBody({ type: "doc", content: [] }) as DocBody, values: {}, unsupportedChars: unsupportedPdfChars }).map((b) => b.code).join() === "missing_title,empty_body");

  console.log("\nРедакции неизменяемы, возврат — новая редакция");
  const editionsBefore = listEditions(db, rulesId);
  let updateBlocked = false;
  try {
    db.prepare("UPDATE document_editions SET body = 'x' WHERE id = ?").run(seedEdition);
  } catch {
    updateBlocked = true;
  }
  let deleteBlocked = false;
  try {
    db.prepare("DELETE FROM document_editions WHERE id = ?").run(seedEdition);
  } catch {
    deleteBlocked = true;
  }
  let docDeleteBlocked = false;
  try {
    db.prepare("DELETE FROM site_documents WHERE id = ?").run(rulesId);
  } catch {
    docDeleteBlocked = true;
  }
  check("триггеры: правка и удаление редакции, удаление системного — отказ", updateBlocked && deleteBlocked && docDeleteBlocked);

  // Черновик без правок идёт за действующей редакцией
  const restored = restoreEdition(db, rulesId, rev(), seedEdition, OPTIONS);
  const afterDoc = getSiteDocument(db, rulesId) as { body: DocBody; currentEditionId: number };
  check("возврат: новая редакция с тем же текстом, сегодняшней датой и источником", restored.ok && restored.edition.id > seedEdition && restored.edition.origin === "restored" && restored.edition.restoredFrom === seedEdition && restored.edition.effectiveDate === "2026-11-02" && restored.edition.bodyJson === getEdition(db, seedEdition)?.bodyJson);
  check("возврат: история выросла на одну, старые не изменились", (() => { const list = listEditions(db, rulesId); return list.length === editionsBefore.length + 1 && editionsBefore.every((e) => JSON.stringify(list.find((x) => x.id === e.id)) === JSON.stringify(e)); })());
  check("возврат: черновик без правок следует за ним", serializeBody(afterDoc.body) === getEdition(db, seedEdition)?.bodyJson);
  check("возврат действующей — отказ", (() => { const r = restoreEdition(db, rulesId, rev(), afterDoc.currentEditionId, OPTIONS); return !r.ok && r.error === "already_current"; })());
  check("чужая редакция — отказ", (() => { const r = restoreEdition(db, rulesId, rev(), 999999, OPTIONS); return !r.ok && r.error === "unknown_edition"; })());
  // Черновик с настоящими правками остаётся
  updateDraft(db, rulesId, rev(), { body: text("Незаконченная правка") });
  const list = listEditions(db, rulesId);
  const older = list.find((e) => e.origin === "published" && e.id !== afterDoc.currentEditionId) as { id: number };
  const keep = restoreEdition(db, rulesId, rev(), older.id, OPTIONS);
  check("возврат: черновик с правками не потерян", keep.ok && serializeBody((getSiteDocument(db, rulesId) as { body: DocBody }).body).includes("Незаконченная правка"));
  // Возврат проходит те же проверки: редакция с полем, которое теперь пусто
  const withKppEdition = listEditions(db, rulesId).find((e) => e.fieldValues.kpp && e.id !== getSiteDocument(db, rulesId)?.currentEditionId);
  db.prepare("UPDATE legal_details SET kpp = NULL").run();
  const refused = restoreEdition(db, rulesId, rev(), withKppEdition?.id as number, OPTIONS);
  check("возврат редакции с незаполненным сейчас полем — отказ", !refused.ok && refused.error === "publish_blocked" && refused.blocks.some((b) => b.code === "missing_fields"));
  db.prepare("UPDATE legal_details SET kpp = '123456789'").run();

  console.log("\nСвои документы");
  const created = createCustomDocument(db, { title: "  Прейскурант  услуг " });
  check("создание: черновик, название очищено, адреса ещё нет, не на сайте", created.ok && created.document.title === "Прейскурант услуг" && created.document.slug === null && created.document.currentEditionId === null);
  check("без названия — отказ", (() => { const r = createCustomDocument(db, { title: "  " }); return !r.ok && r.error === "invalid_title"; })());
  check("длинное название — отказ", (() => { const r = createCustomDocument(db, { title: "Я".repeat(121) }); return !r.ok && r.error === "invalid_title"; })());
  const customId = created.ok ? created.document.id : "";
  const customRev = () => (getSiteDocument(db, customId) as { revision: number }).revision;
  updateDraft(db, customId, customRev(), { body: text("Цены") });
  const pub = publishDocument(db, customId, customRev(), OPTIONS);
  check("первая публикация назначает адрес транслитом", pub.ok && pub.document.slug === "preyskurant-uslug", pub.ok ? String(pub.document.slug) : "");
  updateDraft(db, customId, customRev(), { title: "Новое имя", body: text("Цены 2") });
  const pub2 = publishDocument(db, customId, customRev(), OPTIONS);
  check("переименование: адрес закреплён, название из редакции", pub2.ok && pub2.document.slug === "preyskurant-uslug" && pub2.edition.title === "Новое имя");
  const twin = createCustomDocument(db, { title: "Прейскурант услуг" });
  if (twin.ok) {
    updateDraft(db, twin.document.id, twin.document.revision, { body: text("x") });
    const twinPub = publishDocument(db, twin.document.id, (getSiteDocument(db, twin.document.id) as { revision: number }).revision, OPTIONS);
    check("одинаковое название — другой адрес", twinPub.ok && twinPub.document.slug === "preyskurant-uslug-2");
  }
  const reserved = createCustomDocument(db, { title: "Preview" });
  if (reserved.ok) {
    updateDraft(db, reserved.document.id, reserved.document.revision, { body: text("x") });
    const rPub = publishDocument(db, reserved.document.id, (getSiteDocument(db, reserved.document.id) as { revision: number }).revision, OPTIONS);
    check("адрес preview занят предпросмотром", rPub.ok && rPub.document.slug === "preview-2", rPub.ok ? String(rPub.document.slug) : "");
  }
  check("скрытие своего — можно; системного — нет", setDocumentHidden(db, customId, customRev(), true).ok && getSiteDocument(db, customId)?.isHidden === true && (() => { const r = setDocumentHidden(db, rulesId, rev(), true); return !r.ok && r.error === "system_document"; })());
  let hideBlocked = false;
  try {
    db.prepare("UPDATE site_documents SET is_hidden = 1 WHERE id = ?").run(rulesId);
  } catch {
    hideBlocked = true;
  }
  check("база сама не даёт скрыть системный", hideBlocked);
  const delSystem = deleteCustomDocument(db, rulesId, rev());
  check("удаление системного — отказ", !delSystem.ok && delSystem.error === "system_document");
  const del = deleteCustomDocument(db, customId, customRev());
  check("удаление своего вместе с редакциями", del.ok && getSiteDocument(db, customId) === null && listEditions(db, customId).length === 0);
  const reborn = createCustomDocument(db, { title: "Прейскурант услуг" });
  if (reborn.ok) {
    updateDraft(db, reborn.document.id, reborn.document.revision, { body: text("новый") });
    const rebornPub = publishDocument(db, reborn.document.id, (getSiteDocument(db, reborn.document.id) as { revision: number }).revision, OPTIONS);
    check("адрес удалённого документа не достаётся новому", rebornPub.ok && rebornPub.document.slug !== "preyskurant-uslug", rebornPub.ok ? String(rebornPub.document.slug) : "");
  }
  // Взять редакцию в черновик: сайт не меняется
  const beforeTake = getSiteDocument(db, rulesId) as { currentEditionId: number; revision: number };
  const take = copyEditionToDraft(db, rulesId, beforeTake.revision, seedEdition);
  check("редакция в черновик: черновик заменён, действующая та же, новой редакции нет", take.ok && serializeBody(take.document.body) === getEdition(db, seedEdition)?.bodyJson && take.document.currentEditionId === beforeTake.currentEditionId);
  check("в черновик с устаревшей версией или чужой редакцией — отказ", (() => { const a = copyEditionToDraft(db, rulesId, beforeTake.revision, seedEdition); const b = copyEditionToDraft(db, rulesId, rev(), 999999); return !a.ok && a.error === "stale" && !b.ok && b.error === "unknown_edition"; })());

  console.log("\nПорядок");
  const ids = listSiteDocuments(db).map((d) => d.id);
  const reversed = [...ids].reverse();
  check("новый порядок применён, системные и свои вперемешку", reorderSiteDocuments(db, ids, reversed).ok && listSiteDocuments(db).map((d) => d.id).join() === reversed.join());
  check("устаревший порядок — stale", (() => { const r = reorderSiteDocuments(db, ids, ids); return !r.ok && r.error === "stale"; })());
  check("чужой состав — invalid_order", (() => { const r = reorderSiteDocuments(db, reversed, ids.slice(1)); return !r.ok && r.error === "invalid_order"; })());

  console.log("\nЛимит своих документов");
  const limitDb = openRaw("limit");
  fillSources(limitDb);
  handoffDocuments(limitDb, { demo: true });
  check("лимит считает только свои", createCustomDocument(limitDb, { title: "Один" }, 1).ok && (() => { const r = createCustomDocument(limitDb, { title: "Два" }, 1); return !r.ok && r.error === "limit_reached"; })());
  limitDb.close();
  db.close();

  console.log("\nЗаметки в админке");
  const seedJson = serializeBody(roleSeedBody("privacy"));
  const notes = (editions: { origin: string; body: string }[]) => documentAdminNotesFor("privacy", editions);
  check("есть у каждого системного документа, у своего нет", SYSTEM_DOCUMENT_ROLES.every((role) => documentAdminNotesFor(role, []).length > 0) && documentAdminNotesFor(null, []).length === 0);
  check("заметка о юристе у «Политики» и «Согласия»", ["privacy", "consent"].every((role) => documentAdminNotes[role as "privacy"][0].startsWith("Перед запуском проверьте с юристом")));
  check("демо-редакция её не снимает", notes([{ origin: "seed", body: seedJson }]).length > 0);
  check("перенесённая из PDF, но не опубликованная, не снимает", notes([{ origin: "legacy_pdf", body: "другой" }]).length > 0);
  check("публикация демо-текста без правок не снимает", notes([{ origin: "published", body: seedJson }]).length > 0);
  check("возврат демо-редакции не снимает", notes([{ origin: "restored", body: seedJson }]).length > 0);
  check("публикация другого текста снимает", notes([{ origin: "seed", body: seedJson }, { origin: "published", body: "другой" }]).length === 0);
  check("возврат другого текста снимает", documentAdminNotesFor("consent", [{ origin: "restored", body: "другой" }]).length === 0);
}

async function runWorker(task: string, dbPath: string, arg: Record<string, unknown>): Promise<void> {
  if (task === "open") {
    process.env.DATABASE_PATH = dbPath;
    const { db } = await import("@/lib/db");
    console.log(JSON.stringify({ ok: true, docs: db.prepare("SELECT COUNT(*) FROM site_documents").pluck().get() }));
    return;
  }
  const db = new Database(dbPath, { timeout: 30_000 });
  try {
    if (task === "publish") {
      const result = publishDocument(db, String(arg.id), Number(arg.revision), OPTIONS);
      console.log(JSON.stringify({ ok: result.ok, error: result.ok ? undefined : result.error }));
    }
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
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (out += d));
    child.on("close", (code) => {
      const line = out.trim().split("\n").filter((l) => l.startsWith("{")).pop();
      try {
        resolve({ ...(JSON.parse(line ?? "{}") as Record<string, unknown>), exit: code });
      } catch {
        resolve({ crashed: out.slice(-500), exit: code });
      }
    });
  });
}

async function partRaces(): Promise<void> {
  console.log("\nГонки в разных процессах");
  const dir = path.join(WORK, "race-open", "data");
  fs.mkdirSync(dir, { recursive: true });
  const dbPath = path.join(dir, "hotel.db");
  const opened = await Promise.all(Array.from({ length: 8 }, () => worker("open", dbPath)));
  const check8 = new Database(dbPath);
  check("восемь открытий новой базы разом: без ошибок, пять документов, по одной редакции", opened.every((r) => r.ok === true && r.docs === 5) && (check8.prepare("SELECT COUNT(*) FROM document_editions").pluck().get() as number) === 5, JSON.stringify(opened.filter((r) => r.ok !== true)).slice(0, 400));
  const rulesId = check8.prepare("SELECT id FROM site_documents WHERE role = 'stay_rules'").pluck().get() as string;
  const rev = check8.prepare("SELECT revision FROM site_documents WHERE id = ?").pluck().get(rulesId) as number;
  const edited = updateDraft(check8, rulesId, rev, { body: text("Правка для гонки") });
  const editedRev = edited.ok ? edited.document.revision : 0;
  const before = check8.prepare("SELECT COUNT(*) FROM document_editions").pluck().get() as number;
  check8.close();
  const results = await Promise.all(Array.from({ length: 2 }, () => worker("publish", dbPath, { id: rulesId, revision: editedRev })));
  const final = new Database(dbPath);
  const after = final.prepare("SELECT COUNT(*) FROM document_editions").pluck().get() as number;
  final.close();
  check("две публикации с одной версией: прошла одна, вторая stale, редакция одна", results.filter((r) => r.ok === true).length === 1 && results.filter((r) => r.error === "stale").length === 1 && after === before + 1, JSON.stringify(results));
}

// ── HTTP ───────────────────────────────────────────────────────────────────────────────────

let server: ChildProcess | null = null;
let serverLog = "";
let port = 0;
let cookie = "";

interface Reply {
  status: number;
  headers: http.IncomingHttpHeaders;
  body: Buffer;
  text: string;
  json: Record<string, unknown>;
}

function req(method: string, url: string, options: { json?: unknown; raw?: string; origin?: string | null; headers?: Record<string, string>; noCookie?: boolean } = {}): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const payload = options.json !== undefined ? Buffer.from(JSON.stringify(options.json)) : options.raw !== undefined ? Buffer.from(options.raw) : undefined;
    const headers: Record<string, string> = { ...(options.headers ?? {}) };
    if (options.json !== undefined) headers["content-type"] = "application/json";
    if (payload) headers["content-length"] = String(payload.length);
    if (method !== "GET" && method !== "HEAD" && options.origin !== null) headers.origin = options.origin ?? `http://127.0.0.1:${port}`;
    if (cookie && !options.noCookie) headers.cookie = cookie;
    const request = http.request({ host: "127.0.0.1", port, method, path: encodeURI(url), headers }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (c: Buffer) => chunks.push(c));
      res.on("end", () => {
        const body = Buffer.concat(chunks);
        const responseText = body.toString("utf-8").replace(/<!-- -->/g, "");
        let json: Record<string, unknown> = {};
        try {
          json = JSON.parse(responseText);
        } catch {
          json = {};
        }
        const setCookie = res.headers["set-cookie"];
        if (setCookie && url.includes("/auth/login")) cookie = setCookie.map((c) => c.split(";")[0]).join("; ");
        resolve({ status: res.statusCode ?? 0, headers: res.headers, body, text: responseText, json });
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

const hasBracket = (html: string) => {
  const main = /<main[\s\S]*<\/main>/.exec(html)?.[0] ?? "";
  return /\[[а-яёА-ЯЁ][^\]<]*\]/.test(main);
};

/**
 * Настоящий редактор в своём headless Chrome: вставка идёт через настоящий обработчик paste и схему Tiptap, кнопки панели — настоящими
 * кликами. Настоящего буфера Word здесь нет: его HTML задан образцом. Нет Chrome — шаг пропущен и это сказано.
 */
async function partEditorUi(base: string, read: <T>(run: (db: Database.Database) => T) => T): Promise<void> {
  console.log("\nРедактор в настоящем браузере");
  if (!findChrome()) {
    console.log("  ⚠ Chrome не найден — проверка редактора пропущена (не засчитана)");
    return;
  }
  const made = await req("POST", "/api/admin/legal-documents", { json: { title: "Проба редактора" } });
  const id = made.json.id as string;
  const [cookieName, ...cookieRest] = cookie.split(";")[0].split("=");
  const session = await startUiSession([{ name: cookieName, value: cookieRest.join("="), url: base }]);
  try {
    await session.open(`${base}/admin/legal/documents/${id}`);
    const ready = async (expression: string) => {
      for (let i = 0; i < 120; i++) {
        if (await session.evaluate<boolean>(expression)) return true;
        await sleep(250);
      }
      return false;
    };
    check("редактор загрузился на новом пустом документе", await ready(`Boolean(document.querySelector(".ProseMirror")?.editor)`));

    // Команды панели на пустом документе (раньше не работали: документ без абзаца)
    const clickTool = (label: string) => session.click(`[role=toolbar] button[data-probe="${label}"]`);
    await session.evaluate(`document.querySelectorAll("[role=toolbar] button").forEach((b) => b.setAttribute("data-probe", b.textContent.trim()))`);
    await clickTool("Заголовок");
    check("«Заголовок» работает на пустом документе", await session.evaluate<boolean>(`document.querySelector(".ProseMirror").editor.isActive("heading", { level: 2 })`));
    await clickTool("Абзац");
    await clickTool("Список");
    check("«Список» работает на пустом документе", await session.evaluate<boolean>(`document.querySelector(".ProseMirror").editor.isActive("bulletList")`));
    check("Tab не вкладывает пункт: вложенности нет ни в редакторе, ни на сервере", await session.evaluate<boolean>(`!document.querySelector(".ProseMirror").editor.can().sinkListItem("listItem")`));

    /** Вставить и вернуть текст блоками: как редактор передаст его серверу, после нашей же проверки состава */
    const paste = async (kind: "html" | "text", value: string) => {
      const json = await session.evaluate<string>(`(() => {
        const pm = document.querySelector(".ProseMirror");
        pm.editor.commands.clearContent();
        pm.focus();
        const dt = new DataTransfer();
        dt.setData(${JSON.stringify(kind === "html" ? "text/html" : "text/plain")}, ${JSON.stringify(value)});
        pm.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
        return JSON.stringify(pm.editor.getJSON());
      })()`);
      const raw = JSON.parse(json);
      const body = normalizeBody(raw) as DocBody;
      return { raw, body, lines: resolvedText(resolveBody(body, {})).split("\n"), same: JSON.stringify(normalizeBody(body)) === JSON.stringify(body) };
    };

    const wordMso = (marker: string, text: string) => `<p class="MsoListParagraph" style="mso-list:l0 level1 lfo1"><span style="mso-list:Ignore">${marker}<span>&nbsp;</span></span>${text}</p>`;
    const nested = await paste("html", "<ol><li>Первый</li><ol><li>Подпункт А</li><li>Подпункт Б</li></ol><li>Второй</li></ol>");
    check("вложенный нумерованный список: подпункты не теряются", nested.lines.join("|") === "1. Первый|1. Подпункт А|2. Подпункт Б|2. Второй", nested.lines.join("|"));
    const innerUl = await paste("html", "<ol><li>Первый<ul><li>Точка</li></ul></li><li>Второй</li></ol>");
    check("маркированный список внутри нумерованного не теряется", innerUl.lines.join("|") === "1. Первый|Точка|2. Второй", innerUl.lines.join("|"));
    const liP = await paste("html", "<ol><li><p>Первый пункт</p></li><li><p>Второй пункт</p></li></ol>");
    check("<li><p>: номер не отрывается от текста", liP.lines.join("|") === "1. Первый пункт|2. Второй пункт", liP.lines.join("|"));
    const letters = await paste("html", wordMso("а)", "Паспорт") + wordMso("б)", "Виза") + "<p>См. подпункт б)</p>");
    check("буквенная нумерация Word остаётся в тексте", letters.lines.join("|") === "а) Паспорт|б) Виза|См. подпункт б)", letters.lines.join("|"));
    const roman = await paste("html", wordMso("IV.", "Четвёртый"));
    check("римская нумерация Word остаётся в тексте", roman.lines.join("|") === "IV. Четвёртый", roman.lines.join("|"));
    const dots = await paste("html", wordMso("·", "Пункт один") + wordMso("·", "Пункт два"));
    check("маркер-точка Word становится настоящим списком", dots.body.content[0]?.type === "bulletList" && dots.lines.join("|") === "Пункт один|Пункт два", dots.lines.join("|"));
    const dirty = await paste("html", '<h1 style="color:red">Заголовок</h1><h4>Под</h4><p style="font-size:20pt"><span style="font-family:Arial;color:red">Абзац</span> <b>жирный</b> <i>курсив</i> <a href="https://example.com/x" target="_blank" style="color:green">ссылка</a> <a href="javascript:alert(1)">плохая</a></p><img src="x.png"><table><tr><td>А<table><tr><td>Внутри</td></tr></table></td><td>Б</td></tr></table>');
    const dirtyJson = JSON.stringify(dirty.body);
    check("оформление вычищено: цвет, шрифт, курсив, картинка, плохая ссылка; заголовки и хорошая ссылка на месте", dirty.body.content[0]?.type === "heading" && dirty.body.content[1]?.type === "heading" && !/color|font|italic|image|javascript/.test(dirtyJson) && dirtyJson.includes("https://example.com/x") && dirtyJson.includes("плохая"), dirtyJson.slice(0, 300));
    check("вложенная таблица: ячейки разделены, внутренняя не даёт лишнего абзаца", dirty.lines.includes("А Внутри — Б") && !dirty.lines.includes("Внутри"), dirty.lines.join("|"));
    const pdfText = await paste("text", "Текст из PDF первая строка\nвторая строка абзаца.\n\n• Маркер А\n• Маркер Б\n\n2. Заголовок из PDF\nАбзац под ним.");
    check("текст из PDF: абзац склеен, маркеры — список, номер — заголовок", pdfText.lines.join("|") === "Текст из PDF первая строка вторая строка абзаца.|Маркер А|Маркер Б|2. Заголовок из PDF|Абзац под ним.", pdfText.lines.join("|"));
    const listJson = await paste("html", "<ul><li>Раз<ul><li>Вложен</li></ul></li><li>Два</li></ul>");
    check("вложенный маркированный список: текст цел, вложенности в редакторе нет (редактор и сервер видят одно)", listJson.lines.join("|").includes("Раз") && listJson.lines.join("|").includes("Вложен") && listJson.lines.join("|").includes("Два") && !JSON.stringify(listJson.raw).match(/"listItem","content":\[\{"type":"paragraph"[^\]]*\]\},\{"type":"bulletList"/), JSON.stringify(listJson.raw).slice(0, 300));

    // Сохранение и защита от потери
    await session.evaluate(`document.querySelector(".ProseMirror").editor.commands.setContent({ type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "Сохранённый текст" }] }] }, { emitUpdate: true })`);
    await session.evaluate(`document.querySelectorAll("button").forEach((b) => { if (b.textContent.includes("Сохранить черновик")) b.setAttribute("data-save", "1"); })`);
    await session.click("button[data-save]");
    const saved = await ready(`[...document.querySelectorAll("button")].some((b) => b.textContent.includes("Черновик сохранён"))`);
    check("черновик сохраняется кнопкой", saved && read((db) => (db.prepare("SELECT draft_body FROM site_documents WHERE id = ?").pluck().get(id) as string).includes("Сохранённый текст")));
    await session.evaluate(`document.querySelector(".ProseMirror").editor.commands.setContent({ type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "Правка без сохранения" }] }] }, { emitUpdate: true })`);
    await sleep(300);
    const guarded = await session.evaluate<string>(`(() => {
      const seen = [];
      window.confirm = (text) => { seen.push(text); return false; };
      const link = document.querySelector('a[href="/admin/legal"]');
      link.click();
      return JSON.stringify({ seen, path: location.pathname });
    })()`);
    const guard = JSON.parse(guarded) as { seen: string[]; path: string };
    await sleep(500);
    check("уход по ссылке с несохранёнными правками: спрашивает, при отказе остаётся", guard.seen.length === 1 && (await session.evaluate<string>("location.pathname")).includes(id), guarded);
  } finally {
    await session.close();
    const row = read((db) => db.prepare("SELECT revision FROM site_documents WHERE id = ?").pluck().get(id) as number);
    await req("DELETE", `/api/admin/legal-documents/${id}?revision=${row}`);
  }
}

async function partHttp(): Promise<void> {
  console.log("\nHTTP: своя база с четырьмя старыми PDF, как на сервере");
  const dbPath = initSite("http");
  const prep = new Database(dbPath);
  const manifest = JSON.parse(fs.readFileSync(path.join(PDF_DIR, "manifest.json"), "utf-8")) as { documents: { file: string }[] };
  const titles: Record<string, [string, string | null]> = {
    "pravila-prozhivaniya.pdf": ["Правила проживания", "stay_rules"],
    "usloviya-bronirovaniya.pdf": ["Условия бронирования, оплаты и отмены", null],
    "politika-konfidencialnosti.pdf": ["Политика конфиденциальности", null],
    "soglasie-na-obrabotku-pd.pdf": ["Согласие на обработку персональных данных", null],
  };
  manifest.documents.forEach((entry, index) => {
    const [title, purpose] = titles[entry.file];
    const content = fs.readFileSync(path.join(PDF_DIR, entry.file));
    insertLegacy(prep, { id: String(index).repeat(24), title, content, purpose });
  });
  const unknownPdf = fs.readFileSync(path.join(PDF_DIR, "politika-konfidencialnosti.pdf"));
  insertLegacy(prep, { id: "f".repeat(24), title: "Прейскурант", content: unknownPdf });
  prep.close();

  await startServer(dbPath);
  console.log(`Сервер: http://127.0.0.1:${port}`);
  const read = <T>(run: (db: Database.Database) => T): T => {
    const db = new Database(dbPath, { readonly: true, timeout: 20_000 });
    try {
      return run(db);
    } finally {
      db.close();
    }
  };

  try {
    const ghost = "9".repeat(24);
    const anon: [string, string, { json?: unknown }][] = [
      ["POST", "/api/admin/legal-documents", { json: { title: "x" } }],
      ["PATCH", `/api/admin/legal-documents/${ghost}`, { json: { revision: 1 } }],
      ["DELETE", `/api/admin/legal-documents/${ghost}?revision=1`, {}],
      ["POST", `/api/admin/legal-documents/${ghost}/publish`, { json: { revision: 1 } }],
      ["POST", `/api/admin/legal-documents/${ghost}/restore`, { json: { revision: 1, editionId: 1 } }],
      ["PUT", "/api/admin/legal-documents/order", { json: { expected: [], order: [] } }],
      ["GET", `/api/admin/legal-documents/${ghost}/pdf`, {}],
      ["GET", `/api/admin/documents/${ghost}/file`, {}],
    ];
    for (const [method, url, options] of anon) {
      const r = await req(method, url, { ...options, noCookie: true });
      check(`${method} ${url.replace(ghost, "<id>")} без входа — 401`, r.status === 401, String(r.status));
    }
    const preview = await req("GET", `/documents/preview/${ghost}`, { noCookie: true });
    check("предпросмотр без входа — на вход", [302, 307, 308].includes(preview.status) ? String(preview.headers.location).includes("/admin/login") : preview.text.includes("/admin/login"), String(preview.status));

    const login = await req("POST", "/api/admin/auth/login", { json: ADMIN, noCookie: true });
    check("вход в админку", login.status === 200 && cookie !== "", String(login.status));
    const noOrigin = await req("POST", "/api/admin/legal-documents", { json: { title: "x" }, origin: null });
    const evil = await req("POST", "/api/admin/legal-documents", { json: { title: "x" }, origin: "http://evil.example" });
    check("без своего Origin — 403", noOrigin.status === 403 && evil.status === 403, `${noOrigin.status} ${evil.status}`);
    for (const [method, url] of [["POST", "/api/admin/documents"], ["PUT", `/api/admin/documents/${ghost}/file?revision=1`], ["PATCH", `/api/admin/documents/${ghost}`], ["DELETE", `/api/admin/documents/${ghost}?revision=1`]] as const) {
      const r = await req(method, url, { raw: "%PDF-1.4" });
      check(`загрузки PDF больше нет: ${method} ${url.split("?")[0].replace(ghost, "<id>")}`, r.status === 404 || r.status === 405, String(r.status));
    }

    console.log("\nСтраницы документов");
    for (const doc of SYSTEM_DOCUMENTS) {
      const page = await req("GET", `/documents/${doc.slug}`);
      check(`${doc.slug}: страница, закреплённое название, редакция, плашка демо-режима, без скобок`, page.status === 200 && page.text.includes(doc.title) && page.text.includes("Редакция от 28 октября 2026 года") && page.text.includes("Проект документа · демонстрационный образец") && !hasBracket(page.text), String(page.status));
    }
    const privacyPage = await req("GET", "/documents/privacy");
    check("значения полей подставлены из реквизитов и контактов, домен из адреса сайта", privacyPage.text.includes("ИНН 0000000000") && privacyPage.text.includes(`127.0.0.1`), privacyPage.text.includes("ИНН") ? "домен" : "ИНН");
    const bookingPage = await req("GET", "/documents/booking");
    check("в условиях адрес отеля, а не юридический", /по адресу: \d{6}, /.test(bookingPage.text) && !bookingPage.text.includes("ул. Деловая") && bookingPage.text.includes("Отель «Панорама»"));
    check("в условиях значения из настроек: лимит, часы, пояс, заезд, выезд, ссылка", bookingPage.text.includes("до 5 номеров") && bookingPage.text.includes("ежедневно с 09:00 до 21:00 по московскому времени") && bookingPage.text.includes("Заезд с 14:00, выезд до 12:00") && bookingPage.text.includes("до истечения 14 дней"));
    console.log("\nСтраница документа");
    const crumbs = /<nav aria-label="Хлебные крошки"[\s\S]*?<\/nav>/.exec(bookingPage.text)?.[0] ?? "";
    check("крошки: Главная → Гостям (к разделу документов) → название", crumbs.indexOf(">Главная<") > 0 && crumbs.indexOf('href="/guests#documents"') > crumbs.indexOf(">Главная<") && crumbs.includes(">Гостям<") && crumbs.includes(`>${systemDocument("booking_terms").title}<`), crumbs.slice(0, 300));
    const aside = /<aside[\s\S]*?<\/aside>/.exec(bookingPage.text)?.[0] ?? "";
    check("колонка: закреплена, сверху «Скачать PDF», затем «Распечатать», «Редакция от …», оглавление", /lg:sticky/.test(aside) && aside.includes('href="/documents/booking/pdf?download=1"') && aside.indexOf("Скачать PDF") < aside.indexOf("Распечатать") && aside.indexOf("Распечатать") < aside.indexOf("Редакция от ") && aside.indexOf("Редакция от ") < aside.indexOf("Содержание"));
    check("порядок в разметке: заголовок → действия → текст → «Другие документы»", bookingPage.text.indexOf("<h1") < bookingPage.text.indexOf("<aside") && bookingPage.text.indexOf("</aside>") < bookingPage.text.indexOf('id="section-1"') && bookingPage.text.indexOf('id="section-1"') < bookingPage.text.indexOf('id="other-documents"'));
    check("оглавление свёрнуто в «Содержание» на узком экране, развёрнуто на широком; у каждой ссылки есть заголовок", /<details[^>]*lg:hidden/.test(aside) && /<nav[^>]*hidden[^>]*lg:flex/.test(aside) && [...aside.matchAll(/href="#(section-\d+)"/g)].every((match) => bookingPage.text.includes(`id="${match[1]}"`)) && aside.includes('href="#section-1"'));
    const printCss = fs.readFileSync("app/document-print.css", "utf8");
    const printSelectors = [...printCss.matchAll(/^\s*([^\n{}@/*][^\n{}]*?)[,{ ]*$/gm)].map((match) => match[1].trim()).filter((line) => /^[\[a-z]/.test(line) && !line.includes(":") || line.includes("["));
    check("печать: каждое правило ограничено страницей документа, иначе главная и /booking печатаются пустым листом", printSelectors.length > 0 && printSelectors.every((line) => line.includes("[data-print-root]")) && !/^\s*(header|footer|main|a|h2|h3)\b/m.test(printCss), printSelectors.join(" | "));
    const viewSource = fs.readFileSync("components/documents/DocumentView.tsx", "utf8");
    check("заголовки текста переносят длинные слова; заголовок документа не в <header>", /headingAnchorClass = "[^"]*break-words/.test(viewSource) && !viewSource.includes("<header"));
    for (const doc of SYSTEM_DOCUMENTS) {
      const main = /<main[\s\S]*?<\/main>/.exec((await req("GET", `/documents/${doc.slug}`)).text)?.[0] ?? "";
      check(`${doc.slug}: на странице нет квадратных скобок`, findBracketsInText(main.replace(/<script[\s\S]*?<\/script>/g, "").replace(/<[^>]+>/g, " ")).length === 0);
    }
    const maxRooms = await req("POST", "/api/admin/services/booking-form-settings", { json: { maxRooms: 3 } });
    const changedLimit = await req("GET", "/documents/booking");
    check("лимит в настройках изменён: значение в документе и PDF изменилось без публикации", maxRooms.status === 200 && changedLimit.text.includes("до 3 номеров") && (await extractPdfText((await req("GET", "/documents/booking/pdf")).body)).includes("до 3 номеров"), maxRooms.text.slice(0, 200));
    await req("POST", "/api/admin/services/booking-form-settings", { json: { maxRooms: 5 } });
    check("неизвестный документ — 404", (await req("GET", "/documents/net-takogo")).status === 404);

    console.log("\nСтарые адреса");
    for (const doc of SYSTEM_DOCUMENTS) {
      const legal = await req("GET", `/legal/${doc.slug}`);
      check(`/legal/${doc.slug} → /documents/${doc.slug}`, legal.status === 307 && String(legal.headers.location).endsWith(`/documents/${doc.slug}`), `${legal.status} ${legal.headers.location}`);
      const stub = await req("GET", `/info/${doc.stubSlug}`);
      check(`/info/${doc.stubSlug} → /documents/${doc.slug}`, stub.status === 307 && String(stub.headers.location).endsWith(`/documents/${doc.slug}`), `${stub.status} ${stub.headers.location}`);
    }
    const oldDetails = await req("GET", "/legal/details");
    check("/legal/неизвестный — 404, /legal/details → раздел реквизитов", (await req("GET", "/legal/net-takogo")).status === 404 && oldDetails.status === 307 && String(oldDetails.headers.location).endsWith("/guests#requisites"), `${oldDetails.status} ${oldDetails.headers.location}`);
    const oldPdf = await req("GET", `/documents/${"0".repeat(24)}.pdf`);
    check("старый адрес PDF правил → PDF документа", oldPdf.status === 307 && String(oldPdf.headers.location).endsWith("/documents/stay-rules/pdf"), `${oldPdf.status} ${oldPdf.headers.location}`);
    const oldCustom = await req("GET", `/documents/${"f".repeat(24)}.pdf`);
    check("старый адрес PDF, ещё не опубликованного в новой модели → к списку документов", oldCustom.status === 307 && String(oldCustom.headers.location).endsWith("/guests"), `${oldCustom.status} ${oldCustom.headers.location}`);
    check("неизвестный старый адрес — 404", (await req("GET", `/documents/${ghost}.pdf`)).status === 404);

    console.log("\nPDF по адресу");
    const pdfRes = await req("GET", "/documents/booking/pdf");
    const etag = String(pdfRes.headers.etag);
    const pageText = await extractPdfText(pdfRes.body);
    check("PDF: тип, просмотр по умолчанию, кириллица", pdfRes.status === 200 && pdfRes.headers["content-type"] === "application/pdf" && String(pdfRes.headers["content-disposition"]).startsWith("inline") && pageText.includes("Условия бронирования") && pageText.includes("Проект документа"), String(pdfRes.status));
    const dl = await req("GET", "/documents/booking/pdf?download=1");
    check("?download=1 — скачивание, имя по-русски", String(dl.headers["content-disposition"]).startsWith("attachment") && String(dl.headers["content-disposition"]).includes("filename*=UTF-8''"));
    const cached = await req("GET", "/documents/booking/pdf", { headers: { "if-none-match": etag } });
    check("ETag: 304 без тела", cached.status === 304 && cached.body.length === 0, String(cached.status));
    const head = await req("HEAD", "/documents/booking/pdf");
    check("HEAD: те же заголовки без тела", head.status === 200 && head.body.length === 0 && head.headers.etag === etag);

    console.log("\nПеренос старых PDF при заходе в админку");
    check("до захода текст не разобран", read((db) => db.prepare("SELECT COUNT(*) FROM document_legacy_files WHERE status = 'pending'").pluck().get()) === 5);
    const adminPage = await req("GET", "/admin/legal");
    check("страница админки открывается, загрузки PDF нет", adminPage.status === 200 && adminPage.text.includes("Добавить свой документ") && !adminPage.text.includes("Заменить PDF") && !adminPage.text.includes("Назначение") && !adminPage.text.includes('type="file"'), String(adminPage.status));
    check("текст разобран, файлы на месте", read((db) => db.prepare("SELECT COUNT(*) FROM document_legacy_files WHERE status = 'extracted'").pluck().get()) === 5 && read((db) => db.prepare("SELECT COUNT(*) FROM documents").pluck().get()) === 5);
    const rulesRow = read((db) => db.prepare("SELECT id, revision, current_edition_id AS current FROM site_documents WHERE role = 'stay_rules'").get() as { id: string; revision: number; current: number });
    const rulesEditions = read((db) => db.prepare("SELECT id, origin, effective_date AS date, body FROM document_editions WHERE document_id = ? ORDER BY id").all(rulesRow.id) as { id: number; origin: string; date: string; body: string }[]);
    check("PDF ушёл в историю, действующая — страница от 28 октября", rulesEditions.map((e) => e.origin).join() === "seed,legacy_pdf" && rulesEditions[0].id === rulesRow.current && rulesEditions[1].body.includes("Настоящие правила действуют"), rulesEditions.map((e) => `${e.origin}:${e.date}`).join());
    const customFromPdf = read((db) => db.prepare("SELECT d.id, d.draft_body AS body, d.current_edition_id AS current, d.slug FROM site_documents d WHERE d.role IS NULL").get() as { id: string; body: string; current: number | null; slug: string | null });
    check("несопоставленный PDF: свой документ, текст в черновике, на сайте его нет", customFromPdf.current === null && customFromPdf.slug === null && customFromPdf.body.length > 200);
    check("в админке видно, что этот PDF был на сайте", adminPage.text.includes("Старый PDF был на сайте"));
    const second = await req("GET", "/admin/legal");
    check("повторный заход не создаёт редакций", second.status === 200 && read((db) => db.prepare("SELECT COUNT(*) FROM document_editions WHERE origin = 'legacy_pdf'").pluck().get()) === 5);

    const seedRow = read((db) => db.prepare("SELECT id FROM site_documents WHERE role = 'privacy'").pluck().get() as string);
    const editorPage = await req("GET", `/admin/legal/documents/${seedRow}`);
    check("в админке у документа заметка о юристе и служебные указания, на сайте их нет", editorPage.text.includes("Перед запуском проверьте с юристом") && editorPage.text.includes("Раздел 6:") && !privacyPage.text.includes("Перед запуском проверьте") && !privacyPage.text.includes("До публикации заполнить"));
    const rulesPreview = await req("GET", `/documents/preview/${rulesRow.id}?edition=${rulesEditions[1].id}`);
    check("старая редакция открывается в предпросмотре, текст из PDF", rulesPreview.status === 200 && rulesPreview.text.includes("Настоящие правила действуют") && rulesPreview.text.includes("Просмотр редакции"));
    const editionPdf = await req("GET", `/api/admin/legal-documents/${rulesRow.id}/pdf?edition=${rulesEditions[1].id}&download=1`);
    check("скачать PDF старой редакции: адрес с двумя параметрами работает", editionPdf.status === 200 && documentDownloadHref(`/x/pdf?edition=1`) === "/x/pdf?edition=1&download=1", String(editionPdf.status));
    check("чужая редакция в предпросмотре — 404", (await req("GET", `/documents/preview/${rulesRow.id}?edition=999999`)).status === 404);
    check("редактор документа открывается, название закреплено", (await req("GET", `/admin/legal/documents/${rulesRow.id}`)).text.includes("Системный документ"));
    const adminFile = await req("GET", `/api/admin/documents/${"0".repeat(24)}/file`);
    check("исходный PDF в админке отдаётся", adminFile.status === 200 && adminFile.body.subarray(0, 5).toString() === "%PDF-");

    console.log("\nЧерновик → публикация");
    const body = { type: "doc", content: [{ type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "Раздел один" }] }, { type: "paragraph", content: [{ type: "text", text: "Новые правила, ИНН " }, { type: "field", attrs: { key: "inn" } }, { type: "text", text: "." }] }] };
    const saved = await req("PATCH", `/api/admin/legal-documents/${rulesRow.id}`, { json: { revision: rulesRow.revision, summary: "Кратко   о\nправилах", body } });
    check("черновик сохранён", saved.status === 200, saved.text.slice(0, 200));
    let rev = saved.json.revision as number;
    const stillOld = await req("GET", "/documents/stay-rules");
    check("сайт не изменился", stillOld.text.includes("Редакция от 28 октября 2026 года") && !stillOld.text.includes("Новые правила"));
    const toDraftBad = await req("POST", `/api/admin/legal-documents/${rulesRow.id}/to-draft`, { json: { revision: 1, editionId: rulesEditions[1].id } });
    check("«В черновик» с устаревшей версией — 409, без входа — 401", toDraftBad.status === 409 && (await req("POST", `/api/admin/legal-documents/${rulesRow.id}/to-draft`, { json: { revision: rev, editionId: 1 }, noCookie: true })).status === 401, String(toDraftBad.status));
    const toDraft = await req("POST", `/api/admin/legal-documents/${rulesRow.id}/to-draft`, { json: { revision: rev, editionId: rulesEditions[1].id } });
    const afterTake = await req("GET", "/documents/stay-rules");
    check("«В черновик»: текст PDF в черновике, сайт прежний", toDraft.status === 200 && afterTake.text.includes("Редакция от 28 октября 2026 года") && !afterTake.text.includes("Настоящие правила действуют") && read((db) => (db.prepare("SELECT draft_body FROM site_documents WHERE id = ?").pluck().get(rulesRow.id) as string).includes("Настоящие правила действуют")), toDraft.text.slice(0, 200));
    const resaved = await req("PATCH", `/api/admin/legal-documents/${rulesRow.id}`, { json: { revision: toDraft.json.revision, body } });
    rev = resaved.json.revision as number;
    const draftPreview = await req("GET", `/documents/preview/${rulesRow.id}`);
    check("предпросмотр показывает черновик, не индексируется", draftPreview.text.includes("Новые правила") && draftPreview.text.includes("noindex") && draftPreview.text.includes("Предпросмотр черновика"));
    const draftPdf = await req("GET", `/api/admin/legal-documents/${rulesRow.id}/pdf`);
    check("PDF черновика только под сессией и с текстом черновика", draftPdf.status === 200 && (await extractPdfText(draftPdf.body)).includes("Новые правила"));
    const staleSave = await req("PATCH", `/api/admin/legal-documents/${rulesRow.id}`, { json: { revision: rulesRow.revision, summary: "x" } });
    check("устаревшая вкладка — 409 stale", staleSave.status === 409 && staleSave.json.error === "stale", String(staleSave.status));
    const badInput = await req("PATCH", `/api/admin/legal-documents/${rulesRow.id}`, { json: { revision: rev, lishnee: 1 } });
    check("лишнее поле — 400", badInput.status === 400, String(badInput.status));
    const badBody = await req("PATCH", `/api/admin/legal-documents/${rulesRow.id}`, { json: { revision: rev, body: { type: "paragraph" } } });
    check("не документ — 400", badBody.status === 400, String(badBody.status));
    // Строкой: JSON.stringify такой глубины сам переполнил бы стек
    const deepBody = `{"type":"doc","content":[${'{"type":"blockquote","content":['.repeat(20000)}{"type":"paragraph"}${"]}".repeat(20000)}]}`;
    const deep = await req("PATCH", `/api/admin/legal-documents/${rulesRow.id}`, { raw: `{"revision":${rev},"body":${deepBody}}` });
    check("сверхглубокое тело — 400 или 413, не падение", deep.status === 400 || deep.status === 413, String(deep.status));
    const longSummary = await req("PATCH", `/api/admin/legal-documents/${rulesRow.id}`, { json: { revision: rev, summary: "я".repeat(201) } });
    check("«Кратко» длиннее предела — 400", longSummary.status === 400, String(longSummary.status));
    const xss = await req("PATCH", `/api/admin/legal-documents/${rulesRow.id}`, {
      json: { revision: rev, body: { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "<script>alert(1)</script>", marks: [{ type: "link", attrs: { href: "javascript:alert(1)" } }] }, { type: "text", text: " ссылка", marks: [{ type: "link", attrs: { href: "https://example.com/" } }] }] }, ...body.content] } },
    });
    rev = xss.json.revision as number;
    const xssPage = await req("GET", `/documents/preview/${rulesRow.id}`);
    check("текст экранируется, опасная ссылка снята, нормальная осталась", !xssPage.text.includes("<script>alert(1)") && !xssPage.text.includes('href="javascript') && xssPage.text.includes('href="https://example.com/"'));
    const publish = await req("POST", `/api/admin/legal-documents/${rulesRow.id}/publish`, { json: { revision: rev } });
    check("публикация", publish.status === 200 && publish.json.slug === "stay-rules", publish.text.slice(0, 200));
    rev = publish.json.revision as number;
    const fresh = await req("GET", "/documents/stay-rules");
    const today = new Intl.DateTimeFormat("ru-RU", { day: "numeric", month: "long", year: "numeric", timeZone: "Europe/Moscow" }).format(new Date()).replace(/\s*г\.?$/, " года");
    check("сайт показывает новую редакцию с сегодняшней датой", fresh.text.includes("Новые правила") && fresh.text.includes(`Редакция от ${today}`), today);
    const newPdf = await req("GET", "/documents/stay-rules/pdf");
    const newPdfText = await extractPdfText(newPdf.body);
    check("PDF сразу совпадает с новой редакцией", newPdfText.includes("Новые правила") && newPdfText.includes("ИНН 0000000000") && newPdf.headers.etag !== String((await req("GET", "/documents/cookies/pdf")).headers.etag));
    const noChange = await req("POST", `/api/admin/legal-documents/${rulesRow.id}/publish`, { json: { revision: rev } });
    check("без изменений — отказ", noChange.status === 409 && noChange.json.error === "no_changes", String(noChange.status));
    const blockedSave = await req("PATCH", `/api/admin/legal-documents/${rulesRow.id}`, { json: { revision: rev, body: { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "Срок [указать]" }] }] } } });
    rev = blockedSave.json.revision as number;
    const blockedPublish = await req("POST", `/api/admin/legal-documents/${rulesRow.id}/publish`, { json: { revision: rev } });
    check("заглушка в скобках — отказ с понятным текстом, сайт прежний", blockedPublish.status === 409 && blockedPublish.json.error === "publish_blocked" && String(blockedPublish.json.blocks).includes("[указать]") && !(await req("GET", "/documents/stay-rules")).text.includes("[указать]"), blockedPublish.text.slice(0, 200));

    console.log("\nПоля обновляются сами; очистка реквизитов не даёт пустоты");
    const legalState = await req("GET", "/admin/legal");
    check("админка читается", legalState.status === 200);
    const version = read((db) => db.prepare("SELECT revision FROM legal_details_version").pluck().get()) as number;
    const legalNow = read((db) => db.prepare("SELECT * FROM legal_details").get()) as Record<string, string | null>;
    const changed = await req("PUT", "/api/admin/legal-details", {
      json: { version, form: legalNow.form, formShort: legalNow.form_short, formLabel: legalNow.form_label, name: legalNow.name, inn: "1111111111", kpp: "111111111", ogrn: "1111111111111", ogrnip: "", legalAddress: legalNow.legal_address ?? "", registryNumber: "", registryHref: "", category: "", account: "", bankName: "", bik: "", corrAccount: "" },
    });
    if (changed.status === 200) {
      const updatedPage = await req("GET", "/documents/stay-rules");
      const updatedPdf = await extractPdfText((await req("GET", "/documents/stay-rules/pdf")).body);
      check("новый ИНН сразу на странице и в PDF", updatedPage.text.includes("ИНН 1111111111") && updatedPdf.includes("ИНН 1111111111"));
      const history = read((db) => db.prepare("SELECT id FROM document_editions WHERE document_id = ? AND origin = 'published' ORDER BY id DESC").pluck().get(rulesRow.id)) as number;
      const snapshot = await req("GET", `/documents/preview/${rulesRow.id}?edition=${history}`);
      check("старая редакция показывает значение на момент публикации", snapshot.text.includes("ИНН 0000000000"));
      const legalBody = (version: number, name: string) => ({ json: { version, form: legalNow.form, formShort: legalNow.form_short, formLabel: legalNow.form_label, name, inn: "1111111111", kpp: "111111111", ogrn: "1111111111111", ogrnip: "", legalAddress: legalNow.legal_address ?? "", registryNumber: "", registryHref: "", category: "", account: "", bankName: "", bik: "", corrAccount: "" } });
      // Ручка скобку больше не примет (проверка — check:document-acceptance): значение, сохранённое до запрета, кладётся прямо в базу
      const bracketed = await req("PUT", "/api/admin/legal-details", legalBody(read((db) => db.prepare("SELECT revision FROM legal_details_version").pluck().get()) as number, "[заглушка]"));
      const savedBefore = new Database(dbPath, { timeout: 20_000 });
      savedBefore.prepare("UPDATE legal_details SET name = '[заглушка]' WHERE id = 1").run();
      savedBefore.close();
      const bracketedMain = /<main[\s\S]*?<\/main>/.exec((await req("GET", "/documents/privacy")).text)?.[0] ?? "";
      check("значение со скобкой внесли после публикации: ручка отказывает, а сохранённое раньше на странице заменено значением из снимка редакции", bracketed.status === 400 && !bracketedMain.includes("[заглушка]") && bracketedMain.includes(String(legalNow.name)), String(bracketed.status));
      const glyphs = await req("PUT", "/api/admin/legal-details", legalBody(read((db) => db.prepare("SELECT revision FROM legal_details_version").pluck().get()) as number, "«Проба ☃»"));
      const glyphsMain = /<main[\s\S]*?<\/main>/.exec((await req("GET", "/documents/privacy")).text)?.[0] ?? "";
      const glyphsPdf = await extractPdfText((await req("GET", "/documents/privacy/pdf")).body);
      check("символ вне шрифта PDF внесли после публикации: страница и PDF не расходятся, значение из снимка редакции", glyphs.status === 200 && !glyphsMain.includes("☃") && !glyphsPdf.includes("Проба") && glyphsMain.includes(String(legalNow.name)), String(glyphs.status));
      await req("PUT", "/api/admin/legal-details", legalBody(read((db) => db.prepare("SELECT revision FROM legal_details_version").pluck().get()) as number, String(legalNow.name)));
    } else {
      check("изменение реквизитов через ручку", false, `${changed.status} ${changed.text.slice(0, 300)}`);
    }
    // Документ с полем КПП: после смены ООО на ИП старый КПП не должен остаться рядом с новыми реквизитами
    const kppDoc = await req("POST", "/api/admin/legal-documents", { json: { title: "Документ с КПП" } });
    const kppSaved = await req("PATCH", `/api/admin/legal-documents/${kppDoc.json.id}`, { json: { revision: 1, body: { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "Проверка: " }, { type: "field", attrs: { key: "kpp" } }] }] } } });
    const kppPublished = await req("POST", `/api/admin/legal-documents/${kppDoc.json.id}/publish`, { json: { revision: kppSaved.json.revision } });
    check("документ с КПП опубликован у ООО", kppPublished.status === 200 && (await req("GET", `/documents/${kppPublished.json.slug}`)).text.includes("Проверка: 111111111"), kppPublished.text.slice(0, 160));
    const verIp = read((db) => db.prepare("SELECT revision FROM legal_details_version").pluck().get()) as number;
    const toIp = await req("PUT", "/api/admin/legal-details", {
      json: { version: verIp, form: "entrepreneur", formShort: "ИП", formLabel: "Индивидуальный предприниматель", name: "Проверочный", inn: "111111111111", kpp: "", ogrn: "", ogrnip: "111111111111111", legalAddress: "", registryNumber: "", registryHref: "", category: "", account: "", bankName: "", bik: "", corrAccount: "" },
    });
    const privacyAsIp = await req("GET", "/documents/privacy");
    check("смена ООО на ИП: новые реквизиты на странице, ОГРНИП вместо ОГРН", toIp.status === 200 && privacyAsIp.text.includes("ИП Проверочный") && privacyAsIp.text.includes("ОГРНИП 111111111111111"), toIp.text.slice(0, 200));
    check("смена ООО на ИП: КПП прежней организации не показывается", !/Проверка:\s*(<[^>]*>\s*)*\d/.test((await req("GET", `/documents/${kppPublished.json.slug}`)).text));
    const kppRev = read((db) => db.prepare("SELECT revision FROM site_documents WHERE id = ?").pluck().get(kppDoc.json.id) as number);
    await req("DELETE", `/api/admin/legal-documents/${kppDoc.json.id}?revision=${kppRev}`);
    const verBack = read((db) => db.prepare("SELECT revision FROM legal_details_version").pluck().get()) as number;
    await req("PUT", "/api/admin/legal-details", {
      json: { version: verBack, form: legalNow.form, formShort: legalNow.form_short, formLabel: legalNow.form_label, name: legalNow.name, inn: "1111111111", kpp: "111111111", ogrn: "1111111111111", ogrnip: "", legalAddress: legalNow.legal_address ?? "", registryNumber: "", registryHref: "", category: "", account: "", bankName: "", bik: "", corrAccount: "" },
    });
    const verNow = read((db) => db.prepare("SELECT revision FROM legal_details_version").pluck().get()) as number;
    const cleared = await req("DELETE", `/api/admin/legal-details?revision=${verNow}`);
    if (cleared.status === 200) {
      const clearedPage = await req("GET", "/documents/stay-rules");
      check("реквизиты очищены: опубликованный документ берёт значение из снимка, пустоты нет", clearedPage.status === 200 && /ИНН \d{10}/.test(clearedPage.text));
      const rows = await req("GET", "/admin/legal");
      check("в админке предупреждение «Не заполнено» со ссылкой на реквизиты", rows.text.includes("Не заполнено:") && rows.text.includes("#legal-heading"));
      const rulesNow = read((db) => db.prepare("SELECT revision FROM site_documents WHERE id = ?").pluck().get(rulesRow.id)) as number;
      await req("PATCH", `/api/admin/legal-documents/${rulesRow.id}`, { json: { revision: rulesNow, body } });
      const revNow = read((db) => db.prepare("SELECT revision FROM site_documents WHERE id = ?").pluck().get(rulesRow.id)) as number;
      const missingPublish = await req("POST", `/api/admin/legal-documents/${rulesRow.id}/publish`, { json: { revision: revNow } });
      check("публикация с незаполненным полем заблокирована и называет его", missingPublish.status === 409 && String(missingPublish.json.blocks).includes("Не заполнено: ИНН"), missingPublish.text.slice(0, 200));
    } else {
      check("очистка реквизитов через ручку", false, `${cleared.status} ${cleared.text.slice(0, 300)}`);
    }

    await partEditorUi(`http://127.0.0.1:${port}`, read);

    console.log("\nСвой документ, скрытие, удаление");
    const made = await req("POST", "/api/admin/legal-documents", { json: { title: "Прайс на услуги" } });
    check("создан", made.status === 201, made.text.slice(0, 200));
    const madeId = made.json.id as string;
    const madeSave = await req("PATCH", `/api/admin/legal-documents/${madeId}`, { json: { revision: 1, body: { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "Цены отеля" }] }] } } });
    const madePublish = await req("POST", `/api/admin/legal-documents/${madeId}/publish`, { json: { revision: madeSave.json.revision } });
    check("опубликован, адрес транслитом, страница и PDF есть", madePublish.status === 200 && madePublish.json.slug === "prays-na-uslugi" && (await req("GET", "/documents/prays-na-uslugi")).status === 200 && (await req("GET", "/documents/prays-na-uslugi/pdf")).status === 200, madePublish.text.slice(0, 200));
    const guests = await req("GET", "/guests");
    check("на «Гостям»: список документов со своим документом, карточка ведёт на страницу, скрытых нет", guests.text.includes("Прайс на услуги") && guests.text.includes('href="/documents/stay-rules"') && guests.text.includes('href="/documents/prays-na-uslugi"') && !guests.text.includes("/pdf?download=1") && !guests.text.includes(".pdf\""));
    const hide = await req("PATCH", `/api/admin/legal-documents/${madeId}`, { json: { revision: madePublish.json.revision, isHidden: true } });
    check("скрыт: страница и PDF дают 404, из списка пропал", hide.status === 200 && (await req("GET", "/documents/prays-na-uslugi")).status === 404 && (await req("GET", "/documents/prays-na-uslugi/pdf")).status === 404 && !(await req("GET", "/guests")).text.includes("Прайс на услуги"));
    const madeRev = read((db) => db.prepare("SELECT revision FROM site_documents WHERE id = ?").pluck().get(madeId)) as number;
    const removed = await req("DELETE", `/api/admin/legal-documents/${madeId}?revision=${madeRev}`);
    check("удалён", removed.status === 200 && (await req("GET", `/admin/legal/documents/${madeId}`)).status === 404, String(removed.status));
    const delSystem = await req("DELETE", `/api/admin/legal-documents/${rulesRow.id}?revision=${read((db) => db.prepare("SELECT revision FROM site_documents WHERE id = ?").pluck().get(rulesRow.id))}`);
    const hideSystem = await req("PATCH", `/api/admin/legal-documents/${rulesRow.id}`, { json: { revision: read((db) => db.prepare("SELECT revision FROM site_documents WHERE id = ?").pluck().get(rulesRow.id)), isHidden: true } });
    check("системный: удалить и скрыть нельзя", delSystem.status === 400 && hideSystem.status === 400 && delSystem.json.error === "system_document", `${delSystem.status} ${hideSystem.status}`);

    console.log("\nФорма и подвал");
    const footer = await req("GET", "/documents/cookies");
    check("в подвале ссылки на системные документы с их названиями, старых адресов нет", footer.text.includes('href="/documents/privacy"') && footer.text.includes("Политика обработки персональных данных") && !footer.text.includes('href="/legal/privacy"'));
    const bookingSrc = fs.readFileSync("components/booking-flow/ReviewStep.tsx", "utf-8");
    check("галочки формы ведут на документы условий и согласия", bookingSrc.includes("href={documents.booking_terms.href}") && bookingSrc.includes("href={documents.consent.href}"));

    const errors = serverLog.split("\n").filter((line) => /⨯|Error:|TypeError|ReferenceError/.test(line) && !/проверка: сбой/.test(line));
    check("в журнале сервера нет ошибок", errors.length === 0, errors.slice(0, 5).join(" | "));
  } finally {
    stopServer();
    await sleep(1000);
  }
}

async function main(): Promise<void> {
  console.log(`Рабочая папка проверки: ${WORK} (все базы и файлы — только здесь)`);
  partBody();
  partFields();
  partSeeds();
  partPaste();
  await partPdf();
  partHandoff();
  partLegacy();
  await partExtract();
  partWrites();
  await partRaces();
  if (!process.argv.includes("--skip-http")) await partHttp();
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
      if (process.env.DOCUMENTS_CHECK_KEEP_LOG) fs.writeFileSync(process.env.DOCUMENTS_CHECK_KEEP_LOG, serverLog);
      try {
        fs.rmSync(WORK, { recursive: true, force: true });
      } catch {
        // временная папка ОС уберёт сама
      }
      console.log(failures.length === 0 ? "\nВсё согласовано." : `\nПровалено: ${failures.length}\n${failures.map((f) => `  - ${f}`).join("\n")}`);
      process.exit(failures.length === 0 ? 0 : 1);
    });
}
