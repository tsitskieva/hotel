import "./presentation/scratchEnv"; // ПЕРВЫМ: чистые модули могут тянуть `@/lib/db` — путь базы во временную папку до любого импорта
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { hotelContactsSeed, siteConfig } from "@/config/site.config";
import { resolveDepartmentChannels, type DepartmentContactLookup } from "@/lib/departmentChannels";
import {
  DEPARTMENT_CONTACTS_MAX,
  checkDepartmentContact,
  checkDepartmentContactPatch,
  parseDepartmentHours,
} from "@/lib/departmentContactFields";
import { DEPARTMENT_CONTACT_REFERENCES, departmentContactUsedBy, type DepartmentContactReference } from "@/lib/db/departmentContactReferences";
import { restaurantConfig, restaurantDepartmentIds } from "@/config/restaurant.config";
import {
  createDepartmentContact,
  deleteDepartmentContact,
  readDepartmentContact,
  readDepartmentContacts,
  reorderDepartmentContacts,
  updateDepartmentContact,
} from "@/lib/db/hotelDepartmentContacts";
import { buildContactsView, fillHowToText, type ContactsViewInput } from "@/lib/contactsPage";
import { parseHotelPhone } from "@/lib/hotelContactFields";
import { hotelMapUrl } from "@/lib/hotelContactLinks";
import { createTileStatusTracker, type TileStatus } from "@/lib/mapTileStatus";
import { handoffSocialLinks } from "@/lib/db/hotelSocialLinksHandoff";
import { readSocialLinks, replaceSocialLinks } from "@/lib/db/hotelSocialLinks";
import { checkSocialLinks, parseSocialUrl } from "@/lib/socialLinkFields";
import { SOCIAL_LINKS_MAX, SOCIAL_PLATFORMS, type SocialPlatform } from "@/lib/socialPlatforms";
import type { SocialNetworkLink } from "@/lib/socialPlatforms";
import type { DepartmentContact, HotelContacts } from "@/types";

/**
 * Страница /contacts и контакты подразделений (дополнительные контакты, 0–5).
 *
 *   npm run check:contacts-page
 *
 * Всё во временной папке ОС: свои базы (создаёт `scripts/ensure-admin.ts`, как при первом запуске), своя папка фото,
 * свой `next dev` на свободном порту со своей папкой сборки `tmp/contacts-page-check/next`; писем нет
 * (MAIL_PREVIEW_DIR, SMTP заведомо нерабочий). Рабочая база и рабочая папка фото не открываются. Отдельной production-
 * сборки нет: её даёт `npm run check:first-run -- --prod`.
 *
 * Проверяет:
 *  1. поля контакта подразделения: только почта допустима, ни одного канала — отказ, пределы 80, часы схлопываются;
 *  2. каналы для раздела-потребителя (ресторан): не назначен, нет контакта, только телефон, только почта, нет канала ни
 *     у подразделения, ни у отеля; почтой звонок не подменяется; часов в результате нет;
 *  3. сборка страницы: нет значения — нет карточки и секции, мессенджеры и VK не дублируются, «Как добраться» без
 *     выдуманных цифр, карта только при точке и ключе;
 *  4. итог загрузки тайлов: частичный сбой не убирает карту, полный отказ и тайм-аут — убирают;
 *  5. запись: 0…5 контактов, 6-й — отказ, устаревшая версия во всех операциях, порядок, правка отдельных полей, id не
 *     переиспользуется, защита удаления в той же транзакции без зависимости от чужих таблиц;
 *  6. гонки двух и восьми процессов; обновление прежней базы (данные и схема не меняются, новые таблицы пусты);
 *  7. страница и ручки по настоящему HTTP: 401, 400, 404, 409, независимость контактов отеля, адреса и точки;
 *  8. связи (/guests, /about), исходники (изоляция карты, подписи админки без технических адресов, нет зависимостей
 *     от ресторана).
 *
 * Падение — код 1. Обязательна при правке lib/contactsPage.ts, lib/departmentChannels.ts, lib/departmentContact*.ts,
 * lib/db/hotelDepartmentContacts.ts, lib/db/departmentContactReferences.ts, lib/mapTileStatus.ts, схемы этих таблиц,
 * /api/admin/hotel-department-contacts/**, app/(site)/contacts/**, components/contacts/**,
 * components/admin/contacts/**, components/map/yandexLeaflet.ts.
 */

const arg = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const BIN = path.join(process.cwd(), "node_modules", ".bin");

// ── Исполнитель гонок: одно создание контакта на переданной базе ──────────────────────────────────────────────
if (arg("worker") === "create") {
  const db = new Database(arg("db")!, { fileMustExist: true });
  db.pragma("busy_timeout = 15000");
  const result = createDepartmentContact(
    db,
    { name: arg("name")!, phone: "+7 900 123-45-67", email: null, hours: null },
    arg("version")!
  );
  console.log(JSON.stringify({ ok: result.ok, error: result.ok ? null : result.error }));
  db.close();
  process.exit(0);
}

const WORK = fs.mkdtempSync(path.join(os.tmpdir(), "panorama-contacts-page-"));
const DIST_DIR = path.join("tmp", "contacts-page-check", "next");
const ADMIN = { email: "contacts-page@example.com", password: randomBytes(12).toString("hex") };
const MAIL_DIR = path.join(WORK, "mail");
const failures: string[] = [];
let server: ChildProcess | null = null;
let serverLog = "";
let port = 0;
let cookie = "";

function check(name: string, ok: boolean, detail = ""): void {
  console.log(`  ${ok ? "✓" : "✗"} ${name}${ok || !detail ? "" : ` — ${detail}`}`);
  if (!ok) failures.push(detail ? `${name}: ${detail}` : name);
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function env(dbPath: string, extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  return {
    ...process.env,
    DATABASE_PATH: dbPath,
    MEDIA_DIR: path.join(WORK, "media"),
    ADMIN_EMAIL: ADMIN.email,
    ADMIN_PASSWORD: ADMIN.password,
    SESSION_SECRET: randomBytes(32).toString("base64"),
    ADMIN_EMAIL_TO: ADMIN.email,
    MAIL_PREVIEW_DIR: MAIL_DIR,
    SMTP_HOST: "smtp.contacts-page.invalid",
    SMTP_USER: "contacts-page",
    SMTP_PASS: "contacts-page",
    BOOKING_MODE: "pending",
    PANORAMA_CHECK_DIST_DIR: DIST_DIR,
    // Ключ не настоящий: нужен, чтобы колонка карты на странице была; тайлы с ним не загрузятся — проверка их не ждёт
    YANDEX_TILES_API_KEY: "contacts-page-check-fake-key",
    ...extra,
  };
}

/** Новая база: файл, схема, данные из конфига и администратор — тем же скриптом, что при первом запуске сайта */
function freshDb(name: string, seed = false): string {
  const dbPath = path.join(WORK, name, "hotel.db");
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  for (const script of seed ? ["scripts/ensure-admin.ts", "scripts/seed.ts"] : ["scripts/ensure-admin.ts"]) {
    const run = spawnSync(path.join(BIN, "tsx"), [script], { env: env(dbPath), encoding: "utf-8" });
    if (run.status !== 0) throw new Error(`${script} на ${name} упал:\n${run.stdout}${run.stderr}`);
  }
  return dbPath;
}

function open(dbPath: string): Database.Database {
  const db = new Database(dbPath, { fileMustExist: true });
  db.pragma("busy_timeout = 15000");
  return db;
}

/** Таблицы контактов подразделений и таблицы списка соцсетей (вторая волна задачи): новые, прежний код их не знает */
const DEPT_TABLES = ["hotel_department_contacts", "hotel_department_contacts_state"];
const NEW_TABLES = [...DEPT_TABLES, "hotel_social_links", "hotel_social_links_state"];

/** Каждая строка каждой таблицы, кроме перечисленных */
function fingerprint(db: Database.Database, except: string[] = []): string {
  const tables = (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all() as { name: string }[])
    .map((t) => t.name)
    .filter((t) => !except.includes(t));
  return createHash("sha1")
    .update(JSON.stringify(tables.map((t) => [t, db.prepare(`SELECT * FROM "${t}" ORDER BY rowid`).raw().all()])))
    .digest("hex");
}

function schemaOf(db: Database.Database, except: string[] = []): Record<string, string> {
  const rows = db.prepare("SELECT name, sql FROM sqlite_master WHERE sql IS NOT NULL ORDER BY name").all() as { name: string; sql: string }[];
  return Object.fromEntries(rows.filter((r) => !except.includes(r.name) && !r.name.startsWith("sqlite_")).map((r) => [r.name, r.sql]));
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

function value(input: { name: string; phone?: string; email?: string; hours?: string }) {
  const checked = checkDepartmentContact({ name: input.name, phone: input.phone ?? "", email: input.email ?? "", hours: input.hours ?? "" });
  if (!checked.ok) throw new Error(`фикстура ${input.name}: ${JSON.stringify(checked.errors)}`);
  return checked.value;
}

// ── 1. Поля ─────────────────────────────────────────────────────────────────────────────────────────────────────
function checkFields(): void {
  console.log("\n1. Поля контакта подразделения:");
  const phoneOnly = checkDepartmentContact({ name: "Ресторан", phone: "8 900 123-45-67", email: "", hours: "" });
  check("только телефон — допустимо; приведён к единому виду, пустые почта и часы — null", phoneOnly.ok && phoneOnly.value.email === null && phoneOnly.value.hours === null && /^\+7/.test(phoneOnly.value.phone ?? ""), JSON.stringify(phoneOnly));
  const emailOnly = checkDepartmentContact({ name: "Отдел бронирования", phone: "", email: "booking@example.com", hours: "" });
  check("только почта — допустимо, телефон null", emailOnly.ok && emailOnly.value.phone === null && emailOnly.value.email === "booking@example.com");
  const none = checkDepartmentContact({ name: "SPA", phone: " ", email: "", hours: "ежедневно" });
  check("ни телефона, ни почты — отказ по полю «channel»", !none.ok && "channel" in none.errors && !("phone" in none.errors), JSON.stringify(none));
  const badPhone = checkDepartmentContact({ name: "SPA", phone: "12", email: "", hours: "" });
  check("неверный телефон — ошибка у телефона, а не «нужен канал»", !badPhone.ok && "phone" in badPhone.errors && !("channel" in badPhone.errors));
  const badEmail = checkDepartmentContact({ name: "SPA", phone: "", email: "info@", hours: "" });
  check("неверная почта — ошибка у почты", !badEmail.ok && "email" in badEmail.errors);
  check("пустое название — отказ", !checkDepartmentContact({ name: "  ", phone: "+7 900 123-45-67", email: "", hours: "" }).ok);
  check("название 80 символов — можно, 81 — нельзя", checkDepartmentContact({ name: "я".repeat(80), phone: "+7 900 123-45-67", email: "", hours: "" }).ok && !checkDepartmentContact({ name: "я".repeat(81), phone: "+7 900 123-45-67", email: "", hours: "" }).ok);
  const hours80 = parseDepartmentHours("ч".repeat(80));
  const hours81 = parseDepartmentHours("ч".repeat(81));
  check("часы 80 символов — можно, 81 — нельзя", hours80.ok && !hours81.ok);
  const spaced = parseDepartmentHours("  ежедневно \n  09:00–21:00 ");
  check("часы: переводы строк и повторные пробелы схлопываются", spaced.ok && spaced.value === "ежедневно 09:00–21:00");
  check("часы пустые — null", parseDepartmentHours("   ").ok && (parseDepartmentHours("   ") as { value: string | null }).value === null);
  const patch = checkDepartmentContactPatch({ hours: "  ", phone: "" });
  check("правка: проверяются только присланные поля; пустое — null", patch.ok && patch.value.hours === null && patch.value.phone === null && Object.keys(patch.value).length === 2 && !("name" in patch.value));
  check("правка: неверное присланное поле — ошибка, остальные не затронуты", (() => { const r = checkDepartmentContactPatch({ email: "x@" }); return !r.ok && Object.keys(r.errors).join() === "email"; })());
}

// ── 2. Каналы для раздела-потребителя ───────────────────────────────────────────────────────────────────────────
function checkChannels(): void {
  console.log("\n2. Каналы подразделения для раздела-потребителя (ресторан):");
  const hotel = { phone: "+7 900 000 00 00", email: "info@hotel.example", telegram: "hotel_tg", whatsapp: "+79000000000" };
  const found = (phone: string | null, email: string | null): DepartmentContactLookup => ({
    status: "found",
    contact: { id: 7, name: "Ресторан", phone, email },
  });

  const none = resolveDepartmentChannels({ status: "not_assigned" }, hotel);
  check("контакт не назначен: телефон и почта — основные, источник «hotel»", none.lookup === "not_assigned" && none.phone?.source === "hotel" && none.phone.value === hotel.phone && none.email?.source === "hotel", JSON.stringify(none));
  const missing = resolveDepartmentChannels({ status: "missing", id: 9 }, hotel);
  check("контакт назначен, но его нет: то же, что не назначен, статус «missing»", missing.lookup === "missing" && missing.phone?.source === "hotel" && missing.phone.href === "tel:+79000000000");
  const both = resolveDepartmentChannels(found("+7 900 111 22 33", "rest@hotel.example"), hotel);
  check("есть телефон и почта: берутся они, источник «department»", both.phone?.source === "department" && both.phone.href === "tel:+79001112233" && both.email?.source === "department" && both.email.href === "mailto:rest@hotel.example");
  const phoneOnly = resolveDepartmentChannels(found("+7 900 111 22 33", null), hotel);
  check("только телефон: звонок — телефон подразделения; почта — основная почта отеля", phoneOnly.phone?.source === "department" && phoneOnly.email?.source === "hotel" && phoneOnly.email.value === hotel.email);
  const emailOnly = resolveDepartmentChannels(found(null, "rest@hotel.example"), hotel);
  check("только почта: звонок — основной телефон, НЕ почта; почта подразделения остаётся почтой", emailOnly.phone?.source === "hotel" && emailOnly.phone.value === hotel.phone && emailOnly.phone.href.startsWith("tel:") && emailOnly.email?.source === "department");
  const nowhere = resolveDepartmentChannels(found(null, "rest@hotel.example"), { ...hotel, phone: "  ", telegram: null, whatsapp: null });
  check("нет телефона ни у подразделения, ни у отеля: «позвонить» нет (null), звонок почтой не подменён", nowhere.phone === null && nowhere.email?.href === "mailto:rest@hotel.example");
  const nothing = resolveDepartmentChannels({ status: "not_assigned" }, { phone: "", email: "", telegram: null, whatsapp: null });
  check("нет ничего: ни телефона, ни почты, ни мессенджеров — все действия скрыты", nothing.phone === null && nothing.email === null && nothing.messengers.length === 0);
  check("мессенджеры — глобальные (Telegram, WhatsApp для связи); соцсети отеля мессенджерами не считаются; у подразделений своих нет", same(both.messengers.map((m) => m.key), ["telegram", "whatsapp"]) && none.messengers.every((m) => m.key === "telegram" || m.key === "whatsapp"));
  check("часов работы в результате нет вовсе", same(Object.keys(both).sort(), ["email", "lookup", "messengers", "phone"]) && !JSON.stringify(both).includes("hours"));
}

// ── 3. Сборка страницы ──────────────────────────────────────────────────────────────────────────────────────────
const CONTACTS: HotelContacts = {
  phone: "+7 900 000 00 00",
  email: "info@hotel.example",
  telegram: "hotel_tg",
  whatsapp: "+79000000000",
  address: { postalCode: "367003", city: "Махачкала", street: "ул. Ирчи Казака, 41", district: "Центр" },
  coordinates: { lat: 42.98, lng: 47.5 },
  yandexPlaceUrl: null,
};

/** Страницы отеля в соцсетях из общего списка (в порядке владельца): канал Telegram — не личный Telegram для связи */
const SOCIALS: SocialNetworkLink[] = [
  { platform: "vk", label: "ВКонтакте", href: "https://vk.com/hotel" },
  { platform: "telegram", label: "Telegram", href: "https://t.me/hotel_news" },
];

function viewInput(over: Omit<Partial<ContactsViewInput>, "contacts"> & { contacts?: Partial<HotelContacts> } = {}): ContactsViewInput {
  const { contacts, ...rest } = over;
  const merged = { ...CONTACTS, ...contacts };
  return {
    page: siteConfig.contactsPage,
    contacts: merged,
    departments: [],
    socialLinks: SOCIALS,
    distances: siteConfig.location.distances,
    mapUrl: hotelMapUrl(merged),
    tilesApiKey: "key",
    mapZoom: 16,
    ...rest,
  };
}

function checkView(): void {
  console.log("\n3. Сборка страницы (lib/contactsPage.ts):");
  const full = buildContactsView(viewInput());
  check("полный набор: четыре основные карточки, расположение, «Как добраться», соцсети; подразделений нет — секции нет", !!full.main.phone && !!full.main.email && full.main.messengers.length === 2 && !!full.main.address && !!full.location && !!full.howToGet && !!full.socials && full.departments === null);
  check("адрес: «город, улица», район отдельно", full.main.address?.line === "Махачкала, ул. Ирчи Казака, 41" && full.main.address.district === "Центр");
  check("соцсети — из общего списка в порядке владельца: ВКонтакте, Telegram (канал); название без повторов, личные Telegram и WhatsApp остаются мессенджерами", same(full.socials?.links.map((l) => l.platform), ["vk", "telegram"]) && same(full.socials?.links.map((l) => l.label), ["ВКонтакте", "Telegram"]) && same(full.main.messengers.map((m) => m.key), ["telegram", "whatsapp"]));
  check("нет мессенджеров — карточки нет (соцсети от этого не зависят); пустой список соцсетей — секции нет", buildContactsView(viewInput({ contacts: { telegram: null, whatsapp: null } })).main.messengers.length === 0 && buildContactsView(viewInput({ contacts: { telegram: null, whatsapp: null } })).socials !== null && buildContactsView(viewInput({ socialLinks: [] })).socials === null);
  check("одна соцсеть — секция есть, одна ссылка; без мессенджеров карточки нет", (() => { const v = buildContactsView(viewInput({ contacts: { telegram: null, whatsapp: null }, socialLinks: [SOCIALS[0]!] })); return v.main.messengers.length === 0 && v.socials?.links.length === 1; })());
  const noStreet = buildContactsView(viewInput({ contacts: { address: { ...CONTACTS.address, street: " " } } }));
  check("нет улицы — карточки и строки адреса нет", noStreet.main.address === null && noStreet.location?.address === null);
  check("нет телефона и почты — карточек нет, hasMain зависит от остального", (() => { const v = buildContactsView(viewInput({ contacts: { phone: " ", email: "" } })); return v.main.phone === null && v.main.email === null && v.hasMain; })());
  check("нет ни одного основного контакта — hasMain=false", !buildContactsView(viewInput({ contacts: { phone: "", email: "", telegram: null, whatsapp: null, address: { ...CONTACTS.address, street: "" } } })).hasMain);

  check("карта есть при точке и ключе; нет ключа — карты нет; нет точки — карты нет", !!full.location?.map && buildContactsView(viewInput({ tilesApiKey: "  " })).location?.map === null && buildContactsView(viewInput({ contacts: { coordinates: null } })).location?.map === null);
  const noMap = buildContactsView(viewInput({ tilesApiKey: "", contacts: { coordinates: null } }));
  check("без карты остаются текст, адрес и ссылка на маршрут", !!noMap.location && !!noMap.location.address && noMap.location.text !== "" && noMap.location.routeUrl === null && (buildContactsView(viewInput({ tilesApiKey: "", contacts: { coordinates: null, yandexPlaceUrl: "https://yandex.ru/maps/-/abc" } })).location?.routeUrl ?? "").includes("yandex.ru"));
  const bare = buildContactsView(viewInput({ page: { ...siteConfig.contactsPage, location: { ...siteConfig.contactsPage.location, text: "" } }, distances: [], tilesApiKey: "", contacts: { coordinates: null, address: { ...CONTACTS.address, street: "" } } }));
  check("в расположении нечего показать — секции нет", bare.location === null);

  const items = full.howToGet?.items ?? [];
  check("«Как добраться»: три пункта в порядке конфига, время из ориентиров (одна копия цифр)", same(items.map((i) => i.kind), ["car", "airport", "train"]) && items[1]?.text.includes("25 мин") && items[2]?.text.includes("15 мин"), JSON.stringify(items));
  check("ориентиры расположения — ВСЕ из общего источника (location.distances), без ограничения числа, названия и время не копируются", same(full.location!.landmarks, siteConfig.location.distances) && full.location!.landmarks.length === siteConfig.location.distances.length && full.location!.landmarks.length >= 4 && !JSON.stringify(siteConfig.contactsPage).includes("Главная площадь"));
  const noDistances = buildContactsView(viewInput({ distances: [] }));
  check("нет ориентира — пункт с подстановкой пропадает, цифра не выдумывается; пункт без подстановки остаётся", same(noDistances.howToGet?.items.map((i) => i.kind), ["car"]));
  check("пунктов нет совсем — секции нет", buildContactsView(viewInput({ page: { ...siteConfig.contactsPage, howToGet: { ...siteConfig.contactsPage.howToGet, items: [] } } })).howToGet === null);
  const many = buildContactsView(viewInput({ page: { ...siteConfig.contactsPage, howToGet: { ...siteConfig.contactsPage.howToGet, items: [0, 1, 2, 3].map((i) => ({ kind: "car" as const, title: `П${i}`, text: `Текст ${i}` })) } } }));
  check("больше трёх пунктов — показываются три", many.howToGet?.items.length === 3);
  check("fillHowToText: подстановка и пустой результат", fillHowToText("Около {time} {mode}", { label: "x", time: "5 мин", mode: "пешком", icon: "walk" }) === "Около 5 мин пешком" && fillHowToText("Около {time}", undefined) === null && fillHowToText("Просто текст", undefined) === "Просто текст");

  const dept: DepartmentContact[] = [
    { id: 1, name: "Ресторан", phone: "+7 900 111 22 33", email: null, hours: "ежедневно 12:00–23:00" },
    { id: 2, name: "Брони", phone: null, email: "b@hotel.example", hours: null },
  ];
  const withDept = buildContactsView(viewInput({ departments: dept }));
  check("подразделения: в порядке списка; только почта — без телефона; часы только если заданы", withDept.departments?.items.length === 2 && withDept.departments.items[1]!.phone === null && withDept.departments.items[1]!.email?.href === "mailto:b@hotel.example" && withDept.departments.items[0]!.hours === "ежедневно 12:00–23:00" && withDept.departments.items[1]!.hours === null);
  check("пустой список подразделений — секции нет", buildContactsView(viewInput({ departments: [] })).departments === null);
}

// ── 4. Итог загрузки тайлов ─────────────────────────────────────────────────────────────────────────────────────
function checkTiles(): void {
  console.log("\n4. Загрузка тайлов (lib/mapTileStatus.ts):");
  const run = (script: (t: ReturnType<typeof createTileStatusTracker>, fire: () => void) => void) => {
    const reports: TileStatus[] = [];
    let timer: (() => void) | null = null;
    const tracker = createTileStatusTracker((s) => reports.push(s), (fn) => { timer = fn; return () => { timer = null; }; }, 10_000);
    script(tracker, () => timer?.());
    return reports;
  };
  check("частичный сбой: часть тайлов не пришла, часть пришла — карта остаётся, «недоступна» не сообщается", same(run((t) => { t.tileFailed(); t.tileFailed(); t.tileLoaded(); t.tileLoaded(); t.batchFinished(); }), ["ok"]));
  check("один потерянный тайл и тишина — ничего не сообщается, карта остаётся до таймаута", same(run((t) => { t.tileFailed(); }), []));
  check("все тайлы отказали и пачка закончилась — «недоступна», один раз", same(run((t) => { t.tileFailed(); t.tileFailed(); t.batchFinished(); t.batchFinished(); }), ["unavailable"]));
  check("ни одного тайла за время ожидания — «недоступна»", same(run((_t, fire) => fire()), ["unavailable"]));
  check("таймаут после первого загруженного тайла ничего не меняет", same(run((t, fire) => { t.tileLoaded(); fire(); }), ["ok"]));
  check("после снятия слежения сообщений нет", same(run((t, fire) => { t.dispose(); t.tileFailed(); t.batchFinished(); fire(); }), []));
  check("пачка закончилась без попыток — не «недоступна»", same(run((t) => { t.batchFinished(); }), []));
}

// ── 5. Запись ───────────────────────────────────────────────────────────────────────────────────────────────────
function checkWrites(): void {
  console.log("\n5. Запись контактов подразделений (временная база):");
  const dbPath = freshDb("writes");
  const db = open(dbPath);
  try {
    const tables = (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").pluck().all() as string[]);
    check("на новой базе обе таблицы есть, список пуст, версия «0»", NEW_TABLES.every((t) => tables.includes(t)) && readDepartmentContacts(db).contacts.length === 0 && readDepartmentContacts(db).version === "0");

    const rest0 = fingerprint(db, [...NEW_TABLES, "sqlite_sequence"]);
    const spec = [
      { name: "Отдел бронирования", phone: "+7 900 111-22-33", email: "booking@hotel.example", hours: "ежедневно 08:00–22:00" },
      { name: "Ресторан", email: "restaurant@hotel.example" },
      { name: "SPA и wellness", phone: "+7 900 333-44-55" },
      { name: "Н".repeat(80), phone: "+7 900 444-55-66", hours: "Ч".repeat(80) },
      { name: "Мероприятия", phone: "+7 900 555-66-77", email: "events@hotel.example" },
    ];
    const created: number[] = [];
    let version = "0";
    for (let i = 0; i < spec.length; i += 1) {
      const result = createDepartmentContact(db, value(spec[i]!), version);
      if (!result.ok) {
        check(`создание ${i + 1}-го контакта`, false, JSON.stringify(result));
        return;
      }
      created.push(result.id!);
      version = result.version;
      check(`создан контакт №${i + 1}: список из ${i + 1}, версия «${i + 1}», порядок по созданию`, result.contacts.length === i + 1 && version === String(i + 1) && same(result.contacts.map((c) => c.id), created));
    }
    check("шестой контакт — `limit_reached`, ничего не записано, версия та же, пришёл актуальный список", (() => { const r = createDepartmentContact(db, value({ name: "Шестой", phone: "+7 900 666-77-88" }), version); return !r.ok && r.error === "limit_reached" && r.contacts.length === DEPARTMENT_CONTACTS_MAX && r.version === version && readDepartmentContacts(db).version === version; })());
    check("контакт только с почтой и контакт только с телефоном — в базе, нужные поля null", (() => { const a = readDepartmentContact(db, created[1]!)!; const b = readDepartmentContact(db, created[2]!)!; return a.phone === null && a.email !== null && b.email === null && b.phone !== null; })());
    check("основные контакты и остальная база не затронуты (кроме двух таблиц)", fingerprint(db, [...NEW_TABLES, "sqlite_sequence"]) === rest0);
    const hotelVersion = db.prepare("SELECT updated_at FROM hotel_contacts WHERE id = 1").pluck().get();
    check("версия основных контактов не меняется от операций со списком", typeof hotelVersion === "string");

    // Схема держит правила и без кода записи
    const insert = (sql: string) => { try { db.exec(sql); return true; } catch { return false; } };
    check("схема: нет ни телефона, ни почты — отказ базы", !insert("INSERT INTO hotel_department_contacts (name, sort_order) VALUES ('x', 50)"));
    check("схема: пустое название — отказ базы", !insert("INSERT INTO hotel_department_contacts (name, phone, sort_order) VALUES ('  ', '+7 900 123-45-67', 50)"));
    check("схема: повторный порядковый номер — отказ базы", !insert("INSERT INTO hotel_department_contacts (name, phone, sort_order) VALUES ('x', '+7 900 123-45-67', 0)"));

    // Устаревшая версия во всех операциях
    const before = JSON.stringify(readDepartmentContacts(db));
    const stale = "0";
    const results = [
      createDepartmentContact(db, value({ name: "Устарело", phone: "+7 900 123-45-67" }), stale),
      updateDepartmentContact(db, created[0]!, { hours: "новое" }, stale),
      deleteDepartmentContact(db, created[0]!, stale),
      reorderDepartmentContacts(db, [...created].reverse(), stale),
    ];
    check("устаревшая версия: создание, правка, удаление и порядок — `stale`, каждый отказ несёт актуальный список; ничего не записано", results.every((r) => !r.ok && r.error === "stale" && r.contacts.length === 5) && JSON.stringify(readDepartmentContacts(db)) === before);

    // Правка отдельных полей
    const upd = updateDepartmentContact(db, created[0]!, { hours: "по будням 9–18" }, version);
    if (!upd.ok) return check("правка часов", false, JSON.stringify(upd));
    version = upd.version;
    const afterHours = readDepartmentContact(db, created[0]!)!;
    check("правка: изменились только присланные поля (часы), остальные прежние; версия выросла", afterHours.hours === "по будням 9–18" && afterHours.name === "Отдел бронирования" && afterHours.phone !== null && afterHours.email !== null && version === "6");
    const noop = updateDepartmentContact(db, created[0]!, { name: "Отдел бронирования" }, version);
    check("правка без изменений — успех без роста версии", noop.ok && noop.version === version);
    const clearOnly = updateDepartmentContact(db, created[2]!, { phone: null }, version);
    check("очистить единственный канал нельзя — `invalid_fields`/channel, ничего не записано", !clearOnly.ok && clearOnly.error === "invalid_fields" && "channel" in clearOnly.fields && readDepartmentContact(db, created[2]!)!.phone !== null);
    const swap = updateDepartmentContact(db, created[2]!, { phone: null, email: "spa@hotel.example" }, version);
    check("заменить канал другим за одну правку — можно (канал проверяется по итоговой записи)", swap.ok && readDepartmentContact(db, created[2]!)!.phone === null);
    if (swap.ok) version = swap.version;
    const missingUpdate = updateDepartmentContact(db, 999, { hours: "x" }, version);
    check("правка несуществующего — `not_found`, версия та же", !missingUpdate.ok && missingUpdate.error === "not_found" && missingUpdate.version === version);

    // Порядок
    const reversed = [...created].reverse();
    const ordered = reorderDepartmentContacts(db, reversed, version);
    if (!ordered.ok) return check("порядок", false, JSON.stringify(ordered));
    version = ordered.version;
    const orders = db.prepare("SELECT id, sort_order FROM hotel_department_contacts ORDER BY sort_order").all() as { id: number; sort_order: number }[];
    check("порядок: полный список id применяется (разворот при уникальном порядковом номере), номера 0…4", same(ordered.contacts.map((c) => c.id), reversed) && same(orders.map((o) => o.sort_order), [0, 1, 2, 3, 4]));
    const same1 = reorderDepartmentContacts(db, reversed, version);
    check("тот же порядок — успех без роста версии", same1.ok && same1.version === version);
    const wrongSets = [reversed.slice(1), [...reversed, 99], [reversed[0]!, reversed[0]!, ...reversed.slice(2)], [reversed[0]!, 99, ...reversed.slice(2)]];
    check("состав не совпал (меньше, больше, дубль, чужой id) — `stale`, порядок прежний", wrongSets.every((ids) => { const r = reorderDepartmentContacts(db, ids, version); return !r.ok && r.error === "stale"; }) && same(readDepartmentContacts(db).contacts.map((c) => c.id), reversed));

    // Удаление и стабильный id
    const maxId = Math.max(...created);
    const del = deleteDepartmentContact(db, maxId, version);
    if (!del.ok) return check("удаление", false, JSON.stringify(del));
    version = del.version;
    check("удаление: контакт пропал, остальные на местах", del.contacts.length === 4 && !del.contacts.some((c) => c.id === maxId));
    const delAgain = deleteDepartmentContact(db, maxId, version);
    check("повторное удаление — `not_found`", !delAgain.ok && delAgain.error === "not_found");
    const again = createDepartmentContact(db, value({ name: "Новый после удаления", phone: "+7 900 777-88-99" }), version);
    check("id не переиспользуется: новый контакт получает id больше удалённого", again.ok && again.id! > maxId, `${again.ok ? again.id : "?"} / ${maxId}`);
    if (again.ok) version = again.version;

    checkReferences(db, () => version, (v) => (version = v));
  } finally {
    db.close();
  }
}

function checkReferences(db: Database.Database, getVersion: () => string, setVersion: (v: string) => void): void {
  console.log("\n5б. Защита удаления используемого контакта:");
  // Реестр общий и расширяемый: потребителей может быть сколько угодно, число здесь не закрепляется. Проверяется, что запись
  // ресторана есть и корректна, а защита работает на настоящей операции удаления (шаг 3б)
  const restaurantRef = DEPARTMENT_CONTACT_REFERENCES.find((ref) => /Ресторан/.test(ref.label));
  check(
    "в реестре есть запись ресторана: `ids` (привязка — студийная настройка в конфиге), у неё название потребителя, значение — из конфига",
    restaurantRef?.kind === "ids" && same(restaurantRef.ids(), restaurantDepartmentIds()) && restaurantRef.label.length > 0 && new Set(DEPARTMENT_CONTACT_REFERENCES.map((ref) => ref.label)).size === DEPARTMENT_CONTACT_REFERENCES.length
  );
  const target = readDepartmentContacts(db).contacts[0]!.id;
  // Разделы подключаются записью в реестр («Чем заняться» — привязка гида), но студийные привязки в шаблоне не назначены (null):
  // ни один потребитель реестра не держит контакт, и удаление не блокируется без причины
  check("подключённые разделы не держат контакт, пока привязки студии не назначены", departmentContactUsedBy(db, target, DEPARTMENT_CONTACT_REFERENCES).length === 0);

  // 1. колонка чужой таблицы
  db.exec("CREATE TABLE fixture_consumer (id INTEGER PRIMARY KEY, contact_id INTEGER)");
  db.prepare("INSERT INTO fixture_consumer (contact_id) VALUES (?)").run(target);
  const column: DepartmentContactReference = { kind: "column", table: "fixture_consumer", column: "contact_id", label: "Тестовый раздел" };
  const before = JSON.stringify(readDepartmentContacts(db));
  const blocked = deleteDepartmentContact(db, target, getVersion(), [column]);
  check("ссылка-колонка: удаление отказывает `in_use` с названием потребителя; контакт и версия на месте", !blocked.ok && blocked.error === "in_use" && same(blocked.usedBy, ["Тестовый раздел"]) && JSON.stringify(readDepartmentContacts(db)) === before);
  db.exec("DELETE FROM fixture_consumer");
  check("ссылку убрали — удаление проходит", (() => { const r = deleteDepartmentContact(db, target, getVersion(), [column]); if (r.ok) setVersion(r.version); return r.ok; })());

  // 2. таблицы или колонки нет — ссылки нет, ошибки тоже
  const next = readDepartmentContacts(db).contacts[0]!.id;
  const missingTable: DepartmentContactReference = { kind: "column", table: "restaurant_not_released", column: "contact_id", label: "Ресторан" };
  const missingColumn: DepartmentContactReference = { kind: "column", table: "fixture_consumer", column: "no_such_column", label: "Раздел" };
  const skipped = deleteDepartmentContact(db, next, getVersion(), [missingTable, missingColumn]);
  check("таблицы или колонки потребителя нет (раздел не выложен) — ссылка пропускается без ошибки: контакты от чужих таблиц не зависят", skipped.ok);
  if (skipped.ok) setVersion(skipped.version);

  // 3. студийная привязка в конфиге
  const bound = readDepartmentContacts(db).contacts[0]!.id;
  const fromConfig: DepartmentContactReference = { kind: "ids", label: "Страница ресторана (настройка студии)", ids: () => [bound] };
  const byConfig = deleteDepartmentContact(db, bound, getVersion(), [fromConfig]);
  check("ссылка-функция (привязка в конфиге): `in_use` с названием", !byConfig.ok && byConfig.error === "in_use" && byConfig.usedBy[0]!.includes("ресторана"));
  const otherId = readDepartmentContacts(db).contacts.find((c) => c.id !== bound)!.id;
  const otherOk = deleteDepartmentContact(db, otherId, getVersion(), [fromConfig]);
  check("ссылка на другой контакт не мешает удалению этого", otherOk.ok);
  if (otherOk.ok) setVersion(otherOk.version);

  // 3б. Настоящий реестр по умолчанию и настоящая операция удаления: ресторан привязан в конфиге студии к этому контакту
  const bound3b = readDepartmentContacts(db).contacts[0]!.id;
  const savedBinding = restaurantConfig.contact.departmentId;
  try {
    restaurantConfig.contact.departmentId = bound3b;
    const before3b = JSON.stringify(readDepartmentContacts(db));
    const realBlocked = deleteDepartmentContact(db, bound3b, getVersion());
    check(
      "реестр по умолчанию: контакт, назначенный ресторану в конфиге, не удаляется — `in_use` с названием «Ресторан»; список и версия не изменились",
      !realBlocked.ok && realBlocked.error === "in_use" && realBlocked.usedBy.some((label) => /Ресторан/.test(label)) && JSON.stringify(readDepartmentContacts(db)) === before3b
    );
    check("другие контакты при этом удаляются свободно (используется только назначенный)", departmentContactUsedBy(db, readDepartmentContacts(db).contacts.find((c) => c.id !== bound3b)!.id).length === 0);
    restaurantConfig.contact.departmentId = null;
    check("привязку сняли — тот же контакт больше никем не используется, удаление не заблокировано", departmentContactUsedBy(db, bound3b).length === 0);
  } finally {
    restaurantConfig.contact.departmentId = savedBinding;
  }

  // 4. проверка — в той же транзакции, что удаление
  let inTransaction = false;
  const probe: DepartmentContactReference = { kind: "ids", label: "Проба", ids: () => { inTransaction = db.inTransaction; return []; } };
  const victim = readDepartmentContacts(db).contacts[0]!.id;
  const probed = deleteDepartmentContact(db, victim, getVersion(), [probe]);
  check("проверка ссылок идёт внутри транзакции удаления", inTransaction && probed.ok);
  if (probed.ok) setVersion(probed.version);

  // 5. недопустимое имя в реестре — исключение, транзакция откатывается
  const rows = readDepartmentContacts(db);
  const bad: DepartmentContactReference = { kind: "column", table: "x; DROP TABLE hotel_contacts", column: "c", label: "Плохой" };
  let threw = false;
  try {
    deleteDepartmentContact(db, rows.contacts[0]!.id, rows.version, [bad]);
  } catch {
    threw = true;
  }
  check("недопустимое имя таблицы в реестре — исключение, ничего не удалено, основная таблица цела", threw && JSON.stringify(readDepartmentContacts(db)) === JSON.stringify(rows) && !!db.prepare("SELECT 1 FROM hotel_contacts").get());

  // 6. две ссылки — назвать обе
  db.prepare("INSERT INTO fixture_consumer (contact_id) VALUES (?)").run(rows.contacts[0]!.id);
  const two = deleteDepartmentContact(db, rows.contacts[0]!.id, rows.version, [column, { kind: "ids", label: "Второй", ids: () => [rows.contacts[0]!.id] }]);
  check("несколько потребителей — названы все", !two.ok && two.error === "in_use" && same(two.usedBy, ["Тестовый раздел", "Второй"]));
  db.exec("DROP TABLE fixture_consumer");
}

// ── 6. Гонки и обновление прежней базы ──────────────────────────────────────────────────────────────────────────
function runWorker(dbPath: string, version: string, name: string): Promise<{ ok: boolean; error: string | null }> {
  return new Promise((resolve, reject) => {
    const child = spawn(path.join(BIN, "tsx"), [__filename, "--worker=create", `--db=${dbPath}`, `--version=${version}`, `--name=${name}`], { env: env(dbPath) });
    let out = "";
    let err = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err += d));
    child.on("exit", (code) => {
      try {
        resolve(JSON.parse(out.trim().split("\n").pop() ?? ""));
      } catch {
        reject(new Error(`исполнитель завершился кодом ${code}: ${out}${err}`));
      }
    });
  });
}

async function checkRaces(): Promise<void> {
  console.log("\n6. Гонки процессов:");
  const dbPath = freshDb("races");
  const results = await Promise.all(Array.from({ length: 8 }, (_, i) => runWorker(dbPath, "0", `Гонка ${i + 1}`)));
  const db = open(dbPath);
  try {
    const wins = results.filter((r) => r.ok).length;
    const stale = results.filter((r) => r.error === "stale").length;
    check("восемь процессов создают контакт при одной версии: ровно один успех, остальные — `stale`", wins === 1 && stale === 7, JSON.stringify(results));
    check("в базе один контакт, версия «1»", readDepartmentContacts(db).contacts.length === 1 && readDepartmentContacts(db).version === "1");

    // Предел: четыре контакта, две гонки на последнее место с одной версией
    let version = readDepartmentContacts(db).version;
    for (let i = 0; i < 3; i += 1) {
      const r = createDepartmentContact(db, value({ name: `Заполнение ${i}`, phone: "+7 900 123-45-67" }), version);
      if (r.ok) version = r.version;
    }
    const last = await Promise.all([runWorker(dbPath, version, "Последний А"), runWorker(dbPath, version, "Последний Б")]);
    check("два процесса на последнее место: один занял, второй получил `stale`; контактов ровно пять", last.filter((r) => r.ok).length === 1 && last.filter((r) => r.error === "stale").length === 1 && readDepartmentContacts(db).contacts.length === DEPARTMENT_CONTACTS_MAX, JSON.stringify(last));
    const sixth = await runWorker(dbPath, readDepartmentContacts(db).version, "Шестой");
    check("шестой с актуальной версией — `limit_reached`, контактов по-прежнему пять", !sixth.ok && sixth.error === "limit_reached" && readDepartmentContacts(db).contacts.length === DEPARTMENT_CONTACTS_MAX);
  } finally {
    db.close();
  }
}

async function checkUpgrade(): Promise<void> {
  console.log("\n6б. Обновление прежней базы (до появления таблиц контактов подразделений):");
  const fresh = freshDb("upgrade-fresh", true);
  const oldPath = path.join(WORK, "upgrade-old", "hotel.db");
  fs.mkdirSync(path.dirname(oldPath), { recursive: true });
  const src = open(fresh);
  let freshSchema: Record<string, string>;
  try {
    fs.writeFileSync(oldPath, src.serialize());
    freshSchema = schemaOf(src);
  } finally {
    src.close();
  }

  // «Старая» база: тот же набор, но без двух новых таблиц и с правками владельца в контактах
  const old = open(oldPath);
  old.exec(`DROP TABLE hotel_department_contacts; DROP TABLE hotel_department_contacts_state;`);
  old.prepare("UPDATE hotel_contacts SET phone = '+7 900 555-66-77', address_street = 'ул. Правка владельца, 1', updated_at = '2026-10-01 10:00:00.000' WHERE id = 1").run();
  const rowsBefore = fingerprint(old);
  const schemaBefore = schemaOf(old);
  const contactsBefore = old.prepare("SELECT * FROM hotel_contacts").all();
  const bookingsBefore = old.prepare("SELECT COUNT(*) FROM bookings").pluck().get() as number;
  old.close();
  check("до обновления: двух новых таблиц нет, в базе есть заявки и правки владельца", !Object.keys(schemaBefore).some((n) => DEPT_TABLES.includes(n)) && bookingsBefore > 0);

  const open1 = spawnSync(path.join(BIN, "tsx"), ["scripts/ensure-admin.ts"], { env: env(oldPath), encoding: "utf-8" });
  check("база открывается новым кодом без ошибок", open1.status === 0, `${open1.stdout}${open1.stderr}`.slice(-600));
  const upgraded = open(oldPath);
  try {
    const schemaAfter = schemaOf(upgraded);
    const tables = upgraded.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").pluck().all() as string[];
    check("созданы две новые таблицы, обе пусты, версия списка «0»", DEPT_TABLES.every((t) => tables.includes(t)) && readDepartmentContacts(upgraded).contacts.length === 0 && readDepartmentContacts(upgraded).version === "0");
    check("все прежние данные в тех же значениях (каждая строка каждой прежней таблицы)", fingerprint(upgraded, DEPT_TABLES) === rowsBefore);
    check("схема прежних таблиц, индексов и триггеров не изменилась", same(Object.fromEntries(Object.entries(schemaAfter).filter(([n]) => !DEPT_TABLES.includes(n) && !n.startsWith("sqlite_autoindex_hotel_department"))), schemaBefore));
    check("новые таблицы — той же схемы, что на новой базе", DEPT_TABLES.every((t) => schemaAfter[t] === freshSchema[t]));
    check("правки владельца в основных контактах и заявки не затронуты", same(upgraded.prepare("SELECT * FROM hotel_contacts").all(), contactsBefore) && (upgraded.prepare("SELECT COUNT(*) FROM bookings").pluck().get() as number) === bookingsBefore);
    const stable = fingerprint(upgraded);
    upgraded.close();
    spawnSync(path.join(BIN, "tsx"), ["scripts/ensure-admin.ts"], { env: env(oldPath), encoding: "utf-8" });
    const again = open(oldPath);
    check("повторное открытие ничего не пишет", fingerprint(again) === stable);
    again.close();
  } finally {
    if (upgraded.open) upgraded.close();
  }

  // База, настоящая «старая»: созданная кодом ДО этой задачи (checkpoint), а не имитацией. Путь — CONTACTS_OLD_DB
  // (временная база, созданная `ensure-admin` + `seed` из папки с прежним кодом); рабочая база не подходит и не нужна
  const realOld = process.env.CONTACTS_OLD_DB;
  if (realOld && fs.existsSync(realOld)) {
    const copyPath = path.join(WORK, "upgrade-real-old", "hotel.db");
    fs.mkdirSync(path.dirname(copyPath), { recursive: true });
    const srcDb = new Database(realOld, { readonly: true, fileMustExist: true });
    try {
      fs.writeFileSync(copyPath, srcDb.serialize());
    } finally {
      srcDb.close();
    }
    const before = open(copyPath);
    const hadNew = NEW_TABLES.some((t) => !!before.prepare("SELECT 1 FROM sqlite_master WHERE name = ?").get(t));
    const realRows = fingerprint(before, ["legacy_handoff"]);
    const realHandoff = JSON.stringify(before.prepare("SELECT key, value FROM legacy_handoff ORDER BY key").all());
    const realSchema = schemaOf(before);
    const realBookings = before.prepare("SELECT COUNT(*) FROM bookings").pluck().get() as number;
    before.close();
    const run = spawnSync(path.join(BIN, "tsx"), ["scripts/ensure-admin.ts"], { env: env(copyPath), encoding: "utf-8" });
    const after = open(copyPath);
    try {
      const schemaAfter = schemaOf(after);
      check("база, созданная прежним кодом (без новых таблиц), открывается новым кодом без ошибок", !hadNew && run.status === 0, `${run.stdout}${run.stderr}`.slice(-500));
      check("прежний код: все прежние данные в тех же значениях, заявки на месте; прежние метки переносов не тронуты (добавилась только «social_links»)", fingerprint(after, [...NEW_TABLES, "legacy_handoff"]) === realRows && JSON.stringify((after.prepare("SELECT key, value FROM legacy_handoff WHERE key <> 'social_links' ORDER BY key").all())) === realHandoff && (after.prepare("SELECT COUNT(*) FROM bookings").pluck().get() as number) === realBookings && realBookings > 0);
      check("прежний код: схема прежних таблиц, индексов и триггеров не изменилась; добавились только четыре новые таблицы (контакты подразделений, соцсети) и их автоиндексы", same(Object.fromEntries(Object.entries(schemaAfter).filter(([n]) => !NEW_TABLES.includes(n) && !n.startsWith("sqlite_autoindex_hotel_department") && !n.startsWith("sqlite_autoindex_hotel_social"))), realSchema) && NEW_TABLES.every((t) => t in schemaAfter) && NEW_TABLES.every((t) => schemaAfter[t] === freshSchema[t]));
      check("прежний код: новые таблицы пусты, версия «0»", readDepartmentContacts(after).contacts.length === 0 && readDepartmentContacts(after).version === "0");
      const legacyVk = after.prepare("SELECT vk_url FROM hotel_contacts").pluck().get() as string | null;
      const migrated = readSocialLinks(after);
      check("прежний код: страница ВКонтакте из vk_url перенесена в список соцсетей без потери ссылки; колонка осталась; метка поставлена", legacyVk !== null && same(migrated.items, [{ platform: "vk", url: (parseSocialUrl("vk", legacyVk) as { value: string }).value }]) && !!after.prepare("SELECT 1 FROM legacy_handoff WHERE key = 'social_links'").get() && !Object.keys(realSchema).includes("hotel_social_links"));
    } finally {
      after.close();
    }
  } else {
    console.log("  · CONTACTS_OLD_DB не задана: проверка на базе, созданной прежним кодом, пропущена (имитация выше выполнена)");
  }

  // Восемь открытий разом на другой «старой» базе
  const oldPath2 = path.join(WORK, "upgrade-old2", "hotel.db");
  fs.mkdirSync(path.dirname(oldPath2), { recursive: true });
  fs.copyFileSync(fresh, oldPath2);
  const old2 = open(oldPath2);
  old2.exec(`DROP TABLE hotel_department_contacts; DROP TABLE hotel_department_contacts_state;`);
  const rows2 = fingerprint(old2);
  old2.close();
  const runs = await Promise.all(
    Array.from({ length: 8 }, () => new Promise<number>((resolve) => {
      const child = spawn(path.join(BIN, "tsx"), ["scripts/ensure-admin.ts"], { env: env(oldPath2) });
      child.on("exit", (code) => resolve(code ?? 1));
    }))
  );
  const after2 = open(oldPath2);
  check("восемь открытий разом прежней базы: все успешны, таблицы одни и те же, данные целы", runs.every((c) => c === 0) && DEPT_TABLES.every((t) => !!after2.prepare("SELECT 1 FROM sqlite_master WHERE name = ?").get(t)) && fingerprint(after2, DEPT_TABLES) === rows2, runs.join());
  after2.close();
}

// ── 7. Настоящий HTTP ───────────────────────────────────────────────────────────────────────────────────────────
interface Reply {
  status: number;
  body: string;
  json: Record<string, unknown>;
}

function request(method: string, url: string, body?: unknown, withCookie = true, extraHeaders: Record<string, string> = {}): Promise<Reply> {
  serverLog += `\n[проверка] ${method} ${url}\n`;
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? "" : JSON.stringify(body);
    const req = http.request(
      {
        host: "127.0.0.1",
        port,
        method,
        path: url,
        headers: {
          ...(body === undefined ? {} : { "content-type": "application/json", "content-length": Buffer.byteLength(payload) }),
          ...(withCookie && cookie ? { cookie } : {}),
          ...extraHeaders,
        },
      },
      (res) => {
        let data = "";
        res.on("data", (chunk) => (data += chunk));
        res.on("end", () => {
          const setCookie = res.headers["set-cookie"];
          if (setCookie) cookie = setCookie.map((c) => c.split(";")[0]).join("; ");
          let json: Record<string, unknown> = {};
          try {
            json = JSON.parse(data);
          } catch {
            json = {};
          }
          resolve({ status: res.statusCode ?? 0, body: data.replace(/<!-- -->/g, ""), json });
        });
      }
    );
    req.on("error", reject);
    req.end(payload);
  });
}

function freePort(): Promise<number> {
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
    env: env(dbPath, { PUBLIC_SITE_URL: `http://127.0.0.1:${port}` }),
    detached: true,
  });
  server.stdout?.on("data", (d) => (serverLog += d));
  server.stderr?.on("data", (d) => (serverLog += d));
  const deadline = Date.now() + 120_000;
  while (Date.now() < deadline && server.exitCode === null) {
    if (/Ready in/.test(serverLog)) {
      const alive = await request("GET", "/robots.txt").then((r) => r.status === 200, () => false);
      if (alive && server.exitCode === null) return;
    }
    await sleep(500);
  }
  throw new Error(`Сервер проверки не поднялся.\n--- журнал сервера ---\n${serverLog.slice(-2000)}`);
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

const mainOf = (body: string) => body.match(/<main[\s\S]*?<\/main>/)?.[0] ?? "";
const sectionOf = (body: string, labelledBy: string) => {
  const start = body.indexOf(`aria-labelledby="${labelledBy}"`);
  if (start < 0) return "";
  const from = body.lastIndexOf("<section", start);
  return body.slice(from, body.indexOf("</section>", start) + 10);
};
const count = (text: string, needle: string) => text.split(needle).length - 1;

async function checkHttp(dbPath: string): Promise<void> {
  console.log("\n7. Страница и ручки по настоящему HTTP:");
  const db = open(dbPath);
  const rowOf = () => db.prepare("SELECT * FROM hotel_contacts WHERE id = 1").get() as Record<string, unknown>;
  try {
    const hotel = db.prepare("SELECT phone, email, telegram, whatsapp FROM hotel_contacts WHERE id = 1").get() as Record<string, string>;

    // Публичная страница при нуле подразделений
    const warm = await request("GET", "/contacts", undefined, false);
    check("страница /contacts открывается (раздел включён, страница есть)", warm.status === 200, String(warm.status));
    const main0 = mainOf(warm.body);
    check("H1 «Контакты» и точный текст вступления", /<h1[^>]*>\s*Контакты\s*<\/h1>/.test(warm.body) && warm.body.includes("По вопросам проживания, бронирования и услуг свяжитесь с командой отеля удобным способом."));
    check("крошки «Главная → Контакты», последнее звено — текущая страница", /aria-label="Хлебные крошки"[\s\S]*Главная[\s\S]*aria-current="page"[^>]*>Контакты/.test(warm.body));
    check("основные карточки: телефон (tel), почта (mailto), мессенджеры, адрес", main0.includes(`href="tel:${hotel.phone.replace(/[^+\d]/g, "")}"`) && main0.includes(`href="mailto:${hotel.email}"`) && main0.includes("Мессенджеры") && main0.includes("Адрес"));
    check("Telegram, WhatsApp и VK в странице по одному разу (канал не дублируется между секциями)", count(main0, "t.me/") === 1 && count(main0, "wa.me/") === 1 && count(main0, "vk.com/") === 1, `${count(main0, "t.me/")}/${count(main0, "wa.me/")}/${count(main0, "vk.com/")}`);
    check("нет секции дополнительных контактов, пока их нет", !main0.includes("contacts-departments-heading") && !main0.includes("Дополнительные контакты"));
    check("нет лишнего: часов и обещаний ответа из референса, формы, FAQ, отзывов, каталога, «Остались вопросы»", !/Ежедневно 08|Ответим в течение|Остались вопросы|<form|Частые вопросы|FAQ|Отзывы гостей/.test(main0));
    check("расположение: заголовок, адрес, «Построить маршрут» — один раз, внешняя ссылка", main0.includes("В центре города") && count(main0, "Построить маршрут") >= 1 && /href="https:\/\/yandex\.ru\/maps[^"]*"[^>]*target="_blank"/.test(main0));
    check("«Как добраться»: три пункта, цифры из ориентиров, без ссылок и стрелок внутри пунктов", (() => { const how = sectionOf(main0, "contacts-how-heading"); return how.includes("На автомобиле") && how.includes("Из аэропорта") && how.includes("С ж/д вокзала") && how.includes("25 мин") && !/<a[\s>]/.test(how) && !how.includes("→"); })());
    check("колонка карты на месте (есть точка и ключ), карта грузится на клиенте", main0.includes("aspect-[4/3]"));
    const landmarkLabels = siteConfig.location.distances.map((d) => d.label);
    const locationHtml = sectionOf(main0, "contacts-location-heading");
    check(`расположение: все ${landmarkLabels.length} ориентира из общего источника (${landmarkLabels.join(", ")}) с временем, а не первые два`, landmarkLabels.length >= 4 && landmarkLabels.every((l) => locationHtml.includes(l)) && siteConfig.location.distances.every((d) => locationHtml.includes(d.time)));
    check("карточка адреса: «Показать на карте ↓» — якорь на блок карты, пока карта есть; блок карты имеет этот id", main0.includes("Показать на карте") && main0.includes('href="#contacts-map"') && main0.includes('id="contacts-map"'));
    const cardsHtml = main0.slice(0, main0.indexOf("contacts-location-heading"));
    const messengerCard = cardsHtml.slice(cardsHtml.indexOf("Мессенджеры"), cardsHtml.indexOf("Адрес"));
    check("мессенджеры — «Telegram →», «WhatsApp →»: ссылка на всю строку, hover и видимый фокус, без вложенных ссылок", /Telegram[\s\S]{0,300}→/.test(messengerCard) && /WhatsApp[\s\S]{0,300}→/.test(messengerCard) && messengerCard.includes("hover:bg-accent-soft") && messengerCard.includes("focus-visible:outline-2") && !/<a\b(?:(?!<\/a>)[\s\S])*<a\b/.test(messengerCard));

    // Каналы и точка: нет значений — нет карточек
    db.prepare("UPDATE hotel_contacts SET telegram = NULL, whatsapp = NULL").run();
    const noChannels = mainOf((await request("GET", "/contacts", undefined, false)).body);
    check("нет мессенджеров — нет карточки мессенджеров, а страницы отеля в соцсетях (общий список) остаются", !noChannels.includes("Мессенджеры") && noChannels.includes("contacts-socials-heading") && count(noChannels, "t.me/") === 0 && count(noChannels, "vk.com/") === 1);
    db.prepare("UPDATE hotel_contacts SET telegram = ?, whatsapp = ?").run(hotel.telegram, hotel.whatsapp);
    const lat = db.prepare("SELECT latitude FROM hotel_contacts").pluck().get();
    const lng = db.prepare("SELECT longitude FROM hotel_contacts").pluck().get();
    const card = db.prepare("SELECT yandex_place_url FROM hotel_contacts").pluck().get();
    db.prepare("UPDATE hotel_contacts SET latitude = NULL, longitude = NULL, yandex_place_url = NULL").run();
    const noPoint = mainOf((await request("GET", "/contacts", undefined, false)).body);
    check("нет точки и ссылки на карточку — нет колонки карты и нет кнопки маршрута (строить нечего); остаются текст и адрес, пустой плашки нет", !noPoint.includes("aspect-[4/3]") && noPoint.includes("В центре города") && noPoint.includes("ул. ") && !noPoint.includes("Построить маршрут"), String(noPoint.includes("Построить маршрут")));
    db.prepare("UPDATE hotel_contacts SET yandex_place_url = 'https://yandex.ru/maps/-/CHECK'").run();
    const withCard = mainOf((await request("GET", "/contacts", undefined, false)).body);
    check("нет точки, но есть ссылка на карточку — «Построить маршрут» остаётся рабочей ссылкой", withCard.includes("https://yandex.ru/maps/-/CHECK") && !withCard.includes("aspect-[4/3]"));
    db.prepare("UPDATE hotel_contacts SET yandex_place_url = ?, latitude = ?, longitude = ?").run(card, lat, lng);

    // Ручки без входа
    const anon = await Promise.all([
      request("POST", "/api/admin/hotel-department-contacts", { version: "0", name: "A", phone: "+7 900 123-45-67", email: "", hours: "" }, false),
      request("PATCH", "/api/admin/hotel-department-contacts/1", { version: "0", hours: "x" }, false),
      request("DELETE", "/api/admin/hotel-department-contacts/1", { version: "0" }, false),
      request("PUT", "/api/admin/hotel-department-contacts/order", { version: "0", ids: [] }, false),
    ]);
    check("без входа все четыре ручки — 401, ничего не записано", anon.every((r) => r.status === 401) && readDepartmentContacts(db).contacts.length === 0);

    const login = await request("POST", "/api/admin/auth/login", ADMIN);
    check("вход в админку", login.status === 200 && cookie !== "", String(login.status));

    const adminPage0 = await request("GET", "/admin/contacts");
    check("админка: блок «Дополнительные контакты» с пустым списком и кнопкой добавления", adminPage0.status === 200 && adminPage0.body.includes("Дополнительные контакты") && adminPage0.body.includes("Добавить контакт") && adminPage0.body.includes("0 из 5"));

    // Отказы
    const url = "/api/admin/hotel-department-contacts";
    const snapshot = () => JSON.stringify(readDepartmentContacts(db));
    const before = snapshot();
    const bad = await request("POST", url, { version: "0", name: " ", phone: "12", email: "x@", hours: "ч".repeat(81) });
    check("неверные поля — 400 с ошибкой у каждого поля, ничего не записано", bad.status === 400 && same(Object.keys((bad.json.fields ?? {}) as object).sort(), ["email", "hours", "name", "phone"]) && snapshot() === before, JSON.stringify(bad.json));
    const noChannel = await request("POST", url, { version: "0", name: "Без каналов", phone: "", email: "", hours: "" });
    check("ни телефона, ни почты — 400, поле `channel`", noChannel.status === 400 && "channel" in ((noChannel.json.fields ?? {}) as object) && snapshot() === before);
    for (const [name, body] of [
      ["лишний ключ", { version: "0", name: "A", phone: "+7 900 123-45-67", email: "", hours: "", sort_order: 1 }],
      ["без версии", { name: "A", phone: "+7 900 123-45-67", email: "", hours: "" }],
      ["без названия", { version: "0", phone: "+7 900 123-45-67", email: "", hours: "" }],
      ["id в теле", { version: "0", id: 5, name: "A", phone: "+7 900 123-45-67", email: "", hours: "" }],
    ] as const) {
      const reply = await request("POST", url, body);
      check(`${name} — 400 invalid_input, ничего не записано`, reply.status === 400 && reply.json.error === "invalid_input" && snapshot() === before, `${reply.status}`);
    }

    // Создание 0…5 по HTTP и страница на каждом шаге
    let version = "0";
    const added: { id: number; name: string }[] = [];
    const names = ["Отдел бронирования", "Ресторан", "SPA и wellness", "Организация мероприятий", "Служба приёма"];
    const bodies = [
      { phone: "+7 900 111-22-33", email: "booking@hotel.example", hours: "ежедневно 08:00–22:00" },
      { phone: "", email: "restaurant@hotel.example", hours: "" },
      { phone: "+7 900 333-44-55", email: "", hours: "" },
      { phone: "+7 900 444-55-66", email: "events@hotel.example", hours: "пн–пт 09:00–19:00" },
      { phone: "+7 900 555-66-77", email: "", hours: "круглосуточно" },
    ];
    for (let i = 0; i < 5; i += 1) {
      const created = await request("POST", url, { version, name: names[i], ...bodies[i] });
      if (created.status !== 201) {
        check(`создание №${i + 1} по HTTP`, false, `${created.status} ${JSON.stringify(created.json)}`);
        return;
      }
      version = created.json.version as string;
      added.push({ id: created.json.id as number, name: names[i]! });
      const page = await request("GET", "/contacts", undefined, false);
      const section = sectionOf(page.body, "contacts-departments-heading");
      check(`${i + 1} контакт(а): секция есть, ровно ${i + 1} карточек, названия по порядку создания`, count(section, "<li") === i + 1 && names.slice(0, i + 1).every((n, k, all) => section.includes(n) && (k === 0 || section.indexOf(all[k - 1]!) < section.indexOf(n))), `${count(section, "<li")}`);
    }
    const pageFull = await request("GET", "/contacts", undefined, false);
    const sectionFull = sectionOf(pageFull.body, "contacts-departments-heading");
    check("ссылки: телефон — tel:, почта — mailto:; часы — текстом; у контакта только с почтой нет tel:", sectionFull.includes('href="tel:+79001112233"') && sectionFull.includes('href="mailto:booking@hotel.example"') && sectionFull.includes("ежедневно 08:00–22:00") && (() => { const card = sectionFull.slice(sectionFull.indexOf("Ресторан") - 10, sectionFull.indexOf("SPA и wellness")); return card.includes("mailto:restaurant@hotel.example") && !card.includes("tel:"); })());
    check("дополнительные контакты стоят после основных и до соцсетей", (() => { const m = mainOf(pageFull.body); return m.indexOf("Мессенджеры") < m.indexOf("contacts-departments-heading") && m.indexOf("contacts-departments-heading") < m.indexOf("contacts-socials-heading"); })());

    const sixth = await request("POST", url, { version, name: "Шестой", phone: "+7 900 666-77-88", email: "", hours: "" });
    check("шестой — 409 limit_reached, в ответе актуальный список из пяти и версия", sixth.status === 409 && sixth.json.error === "limit_reached" && (sixth.json.contacts as unknown[]).length === 5 && sixth.json.version === version);

    // Устаревшая версия: ответ несёт актуальный список
    const staleCreate = await request("PATCH", `${url}/${added[0]!.id}`, { version: "1", hours: "устарело" });
    check("устаревшая версия — 409 stale, ничего не записано, в ответе актуальные список и версия", staleCreate.status === 409 && staleCreate.json.error === "stale" && staleCreate.json.version === version && readDepartmentContact(db, added[0]!.id)!.hours !== "устарело");
    const missingPatch = await request("PATCH", `${url}/9999`, { version, hours: "x" });
    check("правка несуществующего — 404 not_found", missingPatch.status === 404 && missingPatch.json.error === "not_found");
    check("неверный id в адресе — 404", (await request("PATCH", `${url}/abc`, { version, hours: "x" })).status === 404 && (await request("DELETE", `${url}/0`, { version })).status === 404);

    // Правка, порядок, удаление
    const expectedPhone = (parseHotelPhone("8 900 999-88-77") as { value: string }).value;
    const patched = await request("PATCH", `${url}/${added[1]!.id}`, { version, phone: "8 900 999-88-77" });
    check("правка: телефон приведён к единому виду, почта и название прежние", patched.status === 200 && readDepartmentContact(db, added[1]!.id)!.phone === expectedPhone && readDepartmentContact(db, added[1]!.id)!.email === "restaurant@hotel.example");
    version = patched.json.version as string;
    const clear = await request("PATCH", `${url}/${added[2]!.id}`, { version, phone: "" });
    check("очистить единственный канал — 400 channel, ничего не записано", clear.status === 400 && "channel" in ((clear.json.fields ?? {}) as object) && readDepartmentContact(db, added[2]!.id)!.phone !== null);
    const newOrder = [added[4]!.id, added[3]!.id, added[2]!.id, added[1]!.id, added[0]!.id];
    const ordered = await request("PUT", `${url}/order`, { version, ids: newOrder });
    check("порядок: PUT применяет полный список; страница показывает новый порядок", ordered.status === 200 && same(readDepartmentContacts(db).contacts.map((c) => c.id), newOrder));
    version = ordered.json.version as string;
    const orderedPage = sectionOf((await request("GET", "/contacts", undefined, false)).body, "contacts-departments-heading");
    check("страница: порядок совпал с сохранённым", names.slice().reverse().every((n, k, all) => k === 0 || orderedPage.indexOf(all[k - 1]!) < orderedPage.indexOf(n)));
    const badOrder = await request("PUT", `${url}/order`, { version, ids: newOrder.slice(1) });
    check("порядок с неполным составом — 409 stale, порядок прежний", badOrder.status === 409 && badOrder.json.error === "stale" && same(readDepartmentContacts(db).contacts.map((c) => c.id), newOrder));
    check("порядок: неверное тело — 400", (await request("PUT", `${url}/order`, { version, ids: ["a"] })).status === 400 && (await request("PUT", `${url}/order`, { version, ids: [1, 2, 3, 4, 5, 6] })).status === 400);

    // Независимость от основных контактов
    const hotelBefore = JSON.stringify(rowOf());
    const removed = await request("DELETE", `${url}/${added[3]!.id}`, { version });
    check("удаление — 200; список из четырёх; строка основных контактов не тронута", removed.status === 200 && (removed.json.contacts as unknown[]).length === 4 && JSON.stringify(rowOf()) === hotelBefore);
    version = removed.json.version as string;
    check("удалённый не показывается на странице", !sectionOf((await request("GET", "/contacts", undefined, false)).body, "contacts-departments-heading").includes("Организация мероприятий"));

    await checkSocialHttp(db);
    await checkMainContactsIndependence(db);

    // Остальные страницы — связи
    const guests = await request("GET", "/guests", undefined, false);
    check("/guests: «Перейти в контакты» ведёт на /contacts (страница теперь есть)", /href="\/contacts"[^>]*>[^<]*Перейти в контакты/.test(guests.body) || (guests.body.includes("Перейти в контакты") && guests.body.includes('href="/contacts"')));
    const about = await request("GET", "/about", undefined, false);
    check("/about: прежняя «Построить маршрут» и спокойная ссылка на /contacts", about.body.includes("Построить маршрут") && /href="\/contacts"[^>]*>Все контакты и как добраться/.test(about.body), "");
    const home = await request("GET", "/", undefined, false);
    check("шапка и подвал: пункт «Контакты» ведёт на /contacts", /href="\/contacts"/.test(home.body));
    const adminPage = await request("GET", "/admin/contacts");
    check("админка: список подразделений с названиями", names.filter((_, i) => i !== 3).every((n) => adminPage.body.includes(n)) && adminPage.body.includes("4 из 5"));

    // Всё, что не контакты, не менялось
    const sections = await Promise.all(["/", "/rooms", "/services"].map((p) => request("GET", p, undefined, false)));
    check("главная, номера и услуги открываются", sections.every((r) => r.status === 200), sections.map((r) => r.status).join());
  } finally {
    db.close();
  }
}

/** Адрес, точка, район и прежнее поле VK независимы; точка — отдельное действие с Origin; невалидные координаты отклоняются */
async function checkMainContactsIndependence(db: Database.Database): Promise<void> {
  console.log("\n7б. Адрес и точка отеля (PUT /api/admin/hotel-contacts и POST …/point):");
  const read = () => db.prepare("SELECT phone, email, telegram, whatsapp, vk_url, address_postal_code, address_city, address_street, address_district, latitude, longitude, yandex_place_url, updated_at FROM hotel_contacts WHERE id = 1").get() as Record<string, unknown>;
  const form = (r: Record<string, unknown>, patch: Record<string, unknown> = {}) => ({
    updatedAt: r.updated_at,
    phone: r.phone,
    email: r.email,
    telegram: (r.telegram as string | null) ?? "",
    whatsapp: (r.whatsapp as string | null) ?? "",
    address: { postalCode: (r.address_postal_code as string | null) ?? "", city: (r.address_city as string | null) ?? "", street: r.address_street },
    yandexPlaceUrl: (r.yandex_place_url as string | null) ?? "",
    ...patch,
  });
  const origin = { origin: `http://127.0.0.1:${port}` };
  const point = (updatedAt: unknown, coordinates: unknown, withOrigin = true) => request("POST", "/api/admin/hotel-contacts/point", { updatedAt, coordinates }, true, withOrigin ? origin : {});
  db.prepare("UPDATE hotel_contacts SET address_district = 'Район до правки' WHERE id = 1").run();
  const start = read();
  const depBefore = JSON.stringify(readDepartmentContacts(db));

  const addressOnly = await request("PUT", "/api/admin/hotel-contacts", form(start, { address: { postalCode: "", city: "Город", street: "ул. Новая, 5" } }));
  const afterAddress = read();
  check("меняется только адрес — точка (широта, долгота) и район остаются прежними", addressOnly.status === 200 && afterAddress.address_street === "ул. Новая, 5" && afterAddress.latitude === start.latitude && afterAddress.longitude === start.longitude && afterAddress.address_district === "Район до правки");
  check("прежнее поле VK (vk_url) форма не трогает", afterAddress.vk_url === start.vk_url);

  const moved = { lat: 42.9, lng: 47.4 };
  check("«Сохранить точку» без Origin — 403, без входа — 401, ничего не записано", (await point(afterAddress.updated_at, moved, false)).status === 403 && (await request("POST", "/api/admin/hotel-contacts/point", { updatedAt: afterAddress.updated_at, coordinates: moved }, false, origin)).status === 401 && JSON.stringify(read()) === JSON.stringify(afterAddress));
  const pointOnly = await point(afterAddress.updated_at, moved);
  const afterPoint = read();
  check("сохраняется только точка — адрес, телефон, район и остальное прежнее, версия выросла", pointOnly.status === 200 && afterPoint.latitude === moved.lat && afterPoint.longitude === moved.lng && afterPoint.address_street === "ул. Новая, 5" && afterPoint.address_district === "Район до правки" && afterPoint.phone === afterAddress.phone && afterPoint.updated_at !== afterAddress.updated_at && pointOnly.json.updatedAt === afterPoint.updated_at);

  const invalid = [
    ["широта вне диапазона", { lat: 91, lng: 47 }],
    ["долгота вне диапазона", { lat: 42, lng: 181 }],
    ["только одна координата", { lat: 42 }],
    ["координата не число", { lat: "42", lng: 47 }],
    ["лишнее поле у точки", { lat: 42, lng: 47, zoom: 16 }],
  ] as const;
  const frozen = JSON.stringify(read());
  for (const [name, coordinates] of invalid) {
    const reply = await point(afterPoint.updated_at, coordinates);
    check(`${name} — 400, ничего не записано`, reply.status === 400 && JSON.stringify(read()) === frozen, String(reply.status));
  }

  // Две вкладки: версия до записи точки устарела
  const staleForm = await request("PUT", "/api/admin/hotel-contacts", form(afterPoint, { updatedAt: afterAddress.updated_at, phone: "+7 900 000 11 22" }));
  const stalePoint = await point(afterAddress.updated_at, { lat: 43, lng: 47 });
  check("форма и точка со старой версией (другая вкладка) — 409 stale, сохранённая точка не перезаписана", staleForm.status === 409 && stalePoint.status === 409 && JSON.stringify(read()) === frozen);
  const continued = await request("PUT", "/api/admin/hotel-contacts", form(afterPoint, { updatedAt: pointOnly.json.updatedAt }));
  check("форма с версией, полученной при записи точки, сохраняется и не возвращает старые координаты", continued.status === 200 && read().latitude === moved.lat);

  const cleared = await point(read().updated_at, null);
  const afterClear = read();
  check("точку можно убрать: обе координаты NULL, адрес прежний", cleared.status === 200 && afterClear.latitude === null && afterClear.longitude === null && afterClear.address_street === "ул. Новая, 5");
  const noPointPage = mainOf((await request("GET", "/contacts", undefined, false)).body);
  check("без точки страница контактов: адрес есть, карты и ссылки «Показать на карте» нет, остаётся внешний маршрут (карточка в Яндекс Картах)", noPointPage.includes("ул. Новая, 5") && !noPointPage.includes("aspect-[4/3]") && !noPointPage.includes("Показать на карте"));
  const restored = await point(read().updated_at, moved);
  check("точку можно поставить снова", restored.status === 200 && read().latitude === moved.lat);
  check("операции с основными контактами не затронули дополнительные", JSON.stringify(readDepartmentContacts(db)) === depBefore);
}

// ── 9. Соцсети отеля: ссылки, список, перенос ───────────────────────────────────────────────────────────────────
function checkSocialFields(): void {
  console.log("\n9. Ссылки соцсетей (lib/socialLinkFields.ts):");
  const good: [SocialPlatform, string, string][] = [
    ["vk", "vk.com/panorama_hotel", "https://vk.com/panorama_hotel"],
    ["vk", "https://m.vk.com/club123456/", "https://m.vk.com/club123456"],
    ["vk", "http://vk.ru/public12345?utm=1#frag", "https://vk.ru/public12345"],
    ["telegram", "t.me/panorama_hotel", "https://t.me/panorama_hotel"],
    ["telegram", "@panorama_hotel", "https://t.me/panorama_hotel"],
    ["telegram", "https://t.me/+AbCdEf12345", "https://t.me/+AbCdEf12345"],
    ["telegram", "https://t.me/joinchat/AbCdEf12345", "https://t.me/joinchat/AbCdEf12345"],
    ["telegram", "telegram.me/panorama_news", "https://telegram.me/panorama_news"],
    ["max", "max.ru/panorama_hotel", "https://max.ru/panorama_hotel"],
    ["max", "https://max.ru/join/AbCd1234Ef", "https://max.ru/join/AbCd1234Ef"],
    ["max", "web.max.ru/panorama_hotel", "https://web.max.ru/panorama_hotel"],
    ["ok", "ok.ru/group/12345678901", "https://ok.ru/group/12345678901"],
    ["ok", "https://ok.ru/profile/123456789", "https://ok.ru/profile/123456789"],
    ["ok", "m.ok.ru/panoramahotel", "https://m.ok.ru/panoramahotel"],
    ["youtube", "youtube.com/@panorama_hotel", "https://youtube.com/@panorama_hotel"],
    ["youtube", "https://www.youtube.com/channel/UCabcdefgh1234567", "https://www.youtube.com/channel/UCabcdefgh1234567"],
    ["youtube", "https://youtube.com/playlist?list=PLabcdefghij123&si=x", "https://youtube.com/playlist?list=PLabcdefghij123"],
    ["rutube", "rutube.ru/channel/1234567/", "https://rutube.ru/channel/1234567"],
  ];
  const badGood = good.filter(([platform, input, expected]) => { const r = parseSocialUrl(platform, input); return !(r.ok && r.value === expected); });
  check(`допустимые форматы всех шести платформ приведены к https без якоря и лишнего запроса (${good.length} ссылок)`, badGood.length === 0, JSON.stringify(badGood.map((g) => [g[0], g[1]])));

  const bad: [SocialPlatform, string][] = [
    ["vk", "javascript:alert(1)"],
    ["vk", "data:text/html,<script>1</script>"],
    ["telegram", "tg://resolve?domain=panorama"],
    ["vk", "ftp://vk.com/hotel"],
    ["vk", "https://user:pass@vk.com/hotel"],
    ["vk", "https://vk.com:8080/hotel"],
    ["vk", "https://vk.com.evil.example/hotel"],
    ["vk", "https://evilvk.com/hotel"],
    ["vk", "https://vk.com"],
    ["vk", "https://vk.com/"],
    ["vk", "https://vk.com/away.php?to=https%3A%2F%2Fevil.example"],
    ["telegram", "https://t.me/+AbC"],
    ["telegram", "https://t.me/ab"],
    ["max", "https://max.ru"],
    ["max", "https://max.ru.evil.example/panorama"],
    ["ok", "https://ok.ru/dk?st.cmd=x"],
    ["ok", "https://odnoklassniki.ru/group/12345678"],
    ["youtube", "https://youtu.be/abcdefghijk"],
    ["youtube", "https://youtube.com/watch?v=abcdefghijk"],
    ["rutube", "https://rutube.ru/video/abcdef"],
    ["rutube", "https://rutube.ru/channel/abc"],
    ["vk", "https://t.me/panorama_hotel"],
    ["telegram", "https://vk.com/panorama_hotel"],
    ["max", "https://vk.com/panorama_hotel"],
    ["ok", "https://youtube.com/@panorama_hotel"],
    ["youtube", "https://rutube.ru/channel/1234567"],
    ["rutube", "https://ok.ru/group/12345678"],
    ["vk", ""],
    ["vk", "   "],
    ["vk", `https://vk.com/${"a".repeat(600)}`],
  ];
  const badAccepted = bad.filter(([platform, input]) => parseSocialUrl(platform, input).ok);
  check(`отклонены: опасные схемы, логин в адресе, порт, чужой и «похожий» домен, корень без страницы, служебные переходы, чужая платформа, пустое, слишком длинное (${bad.length} ссылок)`, badAccepted.length === 0, JSON.stringify(badAccepted));
  const errorText = parseSocialUrl("vk", "https://t.me/x");
  check("ошибка — человеческим языком и называет нужную платформу", !errorText.ok && errorText.error.includes("ВКонтакте"));
  check("платформы: шесть системных, порядок выбора ВКонтакте, Telegram, MAX, Одноклассники, YouTube, Rutube; название «ВКонтакте», а не «VK»", same(SOCIAL_PLATFORMS.map((p) => p.label), ["ВКонтакте", "Telegram", "MAX", "Одноклассники", "YouTube", "Rutube"]) && SOCIAL_LINKS_MAX === 6);

  const okList = checkSocialLinks([{ platform: "telegram", url: "t.me/a_channel" }, { platform: "vk", url: "vk.com/hotel" }]);
  check("список: порядок присланного сохраняется", okList.ok && same(okList.items.map((i) => i.platform), ["telegram", "vk"]));
  const dup = checkSocialLinks([{ platform: "vk", url: "vk.com/a1" }, { platform: "vk", url: "vk.com/b2" }]);
  check("список: повтор платформы — ошибка у платформы", !dup.ok && "vk" in dup.errors);
  const unknown = checkSocialLinks([{ platform: "facebook", url: "facebook.com/x" }]);
  check("список: неизвестная платформа (произвольных нет) — отказ", !unknown.ok && !!unknown.list);
  const tooMany = checkSocialLinks([...SOCIAL_PLATFORMS, { id: "vk" }].map((p) => ({ platform: p.id, url: "x" })));
  check("список: больше шести — отказ", !tooMany.ok && !!tooMany.list);
  const mixed = checkSocialLinks([{ platform: "vk", url: "vk.com/hotel" }, { platform: "max", url: "evil.example/x" }, { platform: "ok", url: "" }]);
  check("список: ошибки по строкам, верные строки без ошибок", !mixed.ok && same(Object.keys(mixed.errors).sort(), ["max", "ok"]));
}

async function checkSocialStore(): Promise<void> {
  console.log("\n9б. Список соцсетей и перенос прежнего VK (временные базы):");
  const seedVk = hotelContactsSeed.footerSocials.find((s) => s.label === "VK")?.href ?? "";
  const expectedVk = parseSocialUrl("vk", seedVk);
  const dbPath = freshDb("social");
  const db = open(dbPath);
  try {
    check("новая база: таблицы списка есть, метка переноса поставлена", ["hotel_social_links", "hotel_social_links_state"].every((t) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE name = ?").get(t)) && !!db.prepare("SELECT 1 FROM legacy_handoff WHERE key = 'social_links'").get());
    const first = readSocialLinks(db);
    check("прежний VK из конфига перенесён без потери ссылки: одна запись «vk», версия «1»", expectedVk.ok && same(first.items, [{ platform: "vk", url: expectedVk.value }]) && first.version === "1", JSON.stringify(first));
    check("личный Telegram и WhatsApp в соцсети не переносятся (Telegram отеля для связи может отличаться от канала)", first.items.every((i) => i.platform === "vk") && (db.prepare("SELECT telegram FROM hotel_contacts").pluck().get() as string | null) !== null);
    check("прежняя колонка vk_url НЕ удалена и не обнулена (перенос не разрушительный)", db.prepare("SELECT vk_url FROM hotel_contacts").pluck().get() === seedVk || (expectedVk.ok && db.prepare("SELECT vk_url FROM hotel_contacts").pluck().get() === expectedVk.value));

    // Запись списка
    const six = SOCIAL_PLATFORMS.map((p) => ({ platform: p.id, url: `https://${p.id}.example/x` }));
    const ok1 = checkSocialLinks([{ platform: "telegram", url: "t.me/hotel_news" }, { platform: "vk", url: "vk.com/hotel" }, { platform: "rutube", url: "rutube.ru/channel/12345" }]);
    if (!ok1.ok) throw new Error("фикстура списка");
    let version = readSocialLinks(db).version;
    const w1 = replaceSocialLinks(db, ok1.items, version);
    check("список сохраняется целиком в присланном порядке; версия растёт", w1.ok && same(w1.items.map((i) => i.platform), ["telegram", "vk", "rutube"]) && w1.version === "2", JSON.stringify(w1));
    version = w1.version;
    const reordered = replaceSocialLinks(db, [...ok1.items].reverse(), version);
    check("перестановка: порядок меняется, записи те же", reordered.ok && same(reordered.items.map((i) => i.platform), ["rutube", "vk", "telegram"]));
    if (reordered.ok) version = reordered.version;
    const same1 = replaceSocialLinks(db, reordered.ok ? reordered.items : [], version);
    check("тот же список — успех без роста версии", same1.ok && same1.version === version);
    const before = JSON.stringify(readSocialLinks(db));
    const staleW = replaceSocialLinks(db, [], "1");
    check("устаревшая версия — `stale`, ничего не записано, ответ несёт актуальный список", !staleW.ok && staleW.error === "stale" && staleW.items.length === 3 && JSON.stringify(readSocialLinks(db)) === before);
    const bads = [
      replaceSocialLinks(db, [{ platform: "vk", url: "https://vk.com/a1" }, { platform: "vk", url: "https://vk.com/b2" }], version),
      replaceSocialLinks(db, [{ platform: "facebook" as SocialPlatform, url: "https://facebook.com/x" }], version),
      replaceSocialLinks(db, [...six, { platform: "vk" as SocialPlatform, url: "https://vk.com/x" }], version),
      replaceSocialLinks(db, [{ platform: "vk", url: "  " }], version),
    ];
    check("запись сама отклоняет повтор платформы, чужую платформу, больше шести и пустую ссылку; ничего не записано", bads.every((r) => !r.ok && r.error === "invalid_items") && JSON.stringify(readSocialLinks(db)) === before);
    const all6 = replaceSocialLinks(db, six, version);
    check("шесть платформ — предел, сохраняются", all6.ok && all6.items.length === 6);
    if (all6.ok) version = all6.version;

    // Удаление не восстанавливается
    const emptied = replaceSocialLinks(db, [], version);
    check("список можно очистить полностью", emptied.ok && emptied.items.length === 0);
    handoffSocialLinks(db);
    check("повторный запуск переноса при непустой колонке vk_url ничего не восстанавливает (метка)", readSocialLinks(db).items.length === 0);
    db.close();
    const reopen = spawnSync(path.join(BIN, "tsx"), ["scripts/ensure-admin.ts"], { env: env(dbPath), encoding: "utf-8" });
    const again = open(dbPath);
    try {
      check("открытие базы новым процессом после удаления владельцем — соцсеть не вернулась", reopen.status === 0 && readSocialLinks(again).items.length === 0 && readSocialLinks(again).version === (emptied.ok ? emptied.version : "?"));

      // Крайние случаи переноса: метку снимаем, колонку правим
      const edge = (setup: () => void, name: string, verify: () => boolean) => {
        again.prepare("DELETE FROM legacy_handoff WHERE key = 'social_links'").run();
        again.prepare("DELETE FROM hotel_social_links").run();
        setup();
        handoffSocialLinks(again);
        check(name, verify() && !!again.prepare("SELECT 1 FROM legacy_handoff WHERE key = 'social_links'").get());
      };
      edge(() => { again.prepare("UPDATE hotel_contacts SET vk_url = NULL").run(); }, "перенос: пустое vk_url — список пуст, метка есть", () => readSocialLinks(again).items.length === 0);
      edge(() => { again.prepare("UPDATE hotel_contacts SET vk_url = 'https://evil.example/x'").run(); }, "перенос: ссылка, не прошедшая проверку, не переносится и не удаляется из колонки; метка ставится", () => readSocialLinks(again).items.length === 0 && again.prepare("SELECT vk_url FROM hotel_contacts").pluck().get() === "https://evil.example/x");
      edge(() => { again.prepare("UPDATE hotel_contacts SET vk_url = 'https://vk.com/legacy_page'").run(); again.prepare("INSERT INTO hotel_social_links (platform, url, sort_order) VALUES ('youtube', 'https://youtube.com/@own', 0)").run(); }, "перенос: список уже заведён — он не перезаписывается прежним VK", () => same(readSocialLinks(again).items, [{ platform: "youtube", url: "https://youtube.com/@own" }]));
      edge(() => { again.prepare("UPDATE hotel_contacts SET vk_url = 'vk.com/legacy_page2'").run(); }, "перенос: прежняя ссылка приводится к https и становится первой записью", () => same(readSocialLinks(again).items, [{ platform: "vk", url: "https://vk.com/legacy_page2" }]));
    } finally {
      again.close();
    }
  } finally {
    if (db.open) db.close();
  }
}

/**
 * «Заменить сохранённый список моим» после «устарело»: запись идёт по актуальной версии, полученной с отказом, и сама её
 * проверяет. Гонка: после получения этой версии другая вкладка изменила список ещё раз — замены нет (`stale`), чужой список
 * не перезаписан и приходит новым актуальным состоянием; черновик остаётся в браузере (проверка исходника редактора).
 */
async function checkSocialRace(db: Database.Database, startVersion: string): Promise<void> {
  console.log("\n9г. «Заменить сохранённый список моим» — гонка с третьей записью:");
  const url = "/api/admin/hotel-social-links";
  const origin = { origin: `http://127.0.0.1:${port}` };
  const post = (body: unknown) => request("POST", url, body, true, origin);
  const mine = [{ platform: "vk", url: "vk.com/mine_draft" }, { platform: "max", url: "max.ru/mine_draft" }];

  // Вкладка A открыта на startVersion; вкладка B сохраняет список — у A версия устарела
  const tabB1 = await post({ version: startVersion, items: [{ platform: "youtube", url: "youtube.com/@tab_b_one" }] });
  const staleA = await post({ version: startVersion, items: mine });
  check("вкладка A с устаревшей версией — 409, ответ несёт актуальный список вкладки B и его версию; ничего не записано", tabB1.status === 200 && staleA.status === 409 && staleA.json.error === "stale" && same((staleA.json.items as { platform: string }[]).map((i) => i.platform), ["youtube"]) && staleA.json.version === tabB1.json.version && same(readSocialLinks(db).items.map((i) => i.platform), ["youtube"]));
  const offered = staleA.json.version as string;

  // Пока A решает, вкладка C снова меняет список
  const tabC = await post({ version: offered, items: [{ platform: "rutube", url: "rutube.ru/channel/42" }, { platform: "youtube", url: "youtube.com/@tab_b_one" }] });
  const beforeReplace = JSON.stringify(readSocialLinks(db));
  const replaceA = await post({ version: offered, items: mine });
  check("замена по версии, которая успела устареть, — 409 stale: список вкладки C не перезаписан и не потерян", tabC.status === 200 && replaceA.status === 409 && replaceA.json.error === "stale" && JSON.stringify(readSocialLinks(db)) === beforeReplace);
  check("новый отказ несёт самое свежее состояние (список C и его версию) — экран покажет его и предложит выбрать заново", same((replaceA.json.items as { platform: string }[]).map((i) => i.platform), ["rutube", "youtube"]) && replaceA.json.version === tabC.json.version && replaceA.json.version !== offered);

  // Замена по свежей версии проходит: проверка версии не отключена, а выполнена
  const replaceAgain = await post({ version: replaceA.json.version, items: mine });
  check("замена по самой свежей версии — 200: сохранён черновик A, версия выросла", replaceAgain.status === 200 && same(readSocialLinks(db).items.map((i) => i.platform), ["vk", "max"]) && replaceAgain.json.version !== replaceA.json.version);
  check("нет обходного пути: ручка не принимает «принудительную» запись (лишние ключи — 400), версия обязательна", (await post({ version: replaceAgain.json.version, force: true, items: mine })).status === 400 && (await post({ items: mine })).status === 400);

  const editor = fs.readFileSync("components/admin/contacts/SocialLinksEditor.tsx", "utf-8");
  const code = editor.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
  const staleBranch = code.slice(code.indexOf('res.status === 409 && data.error === "stale"'), code.indexOf("if (res.status === 400"));
  check("редактор: замена идёт по версии из ответа (`save(stale.version)`), не безусловно; повторный отказ не трогает черновик", /save\(stale\.version\)/.test(code) && !/force|overwrite/i.test(code) && staleBranch.length > 0 && !/setDraft\(/.test(staleBranch) && /setStale\(\{ items: data\.items, version: data\.version \}\)/.test(staleBranch));
  check("редактор: перед заменой названо, что список другой вкладки будет заменён черновиком (оба списка показаны); кнопка — «Заменить сохранённый список моим»", editor.includes("Другая вкладка сохранила список") && editor.includes("заменит его вашим черновиком") && editor.includes("Заменить сохранённый список моим") && !editor.includes("Сохранить мой список поверх") && editor.includes("замена не выполнена"));
}

async function checkSocialHttp(db: Database.Database): Promise<void> {
  console.log("\n9в. Соцсети по настоящему HTTP:");
  const url = "/api/admin/hotel-social-links";
  const origin = { origin: `http://127.0.0.1:${port}` };
  const post = (body: unknown, withCookie = true, headers: Record<string, string> = origin) => request("POST", url, body, withCookie, headers);
  const stored = () => JSON.stringify(readSocialLinks(db));
  const telegramBefore = db.prepare("SELECT telegram FROM hotel_contacts").pluck().get();
  let version = readSocialLinks(db).version;

  const before = stored();
  check("без входа — 401; без Origin — 403; Origin чужого сайта — 403; ничего не записано", (await post({ version, items: [] }, false)).status === 401 && (await post({ version, items: [] }, true, {})).status === 403 && (await post({ version, items: [] }, true, { origin: "https://evil.example" })).status === 403 && stored() === before);
  for (const [name, body] of [
    ["лишний ключ", { version, items: [], extra: 1 }],
    ["лишний ключ у записи", { version, items: [{ platform: "vk", url: "vk.com/hotel", label: "x" }] }],
    ["без версии", { items: [] }],
    ["items не массив", { version, items: "vk" }],
  ] as const) {
    const reply = await post(body);
    check(`${name} — 400 invalid_input, ничего не записано`, reply.status === 400 && reply.json.error === "invalid_input" && stored() === before, String(reply.status));
  }
  const badFields = await post({ version, items: [{ platform: "vk", url: "javascript:alert(1)" }, { platform: "telegram", url: "https://vk.com/x" }, { platform: "max", url: "max.ru/hotel" }] });
  check("неверные ссылки — 400 с ошибками по платформам (vk, telegram), верная строка без ошибки; ничего не записано", badFields.status === 400 && same(Object.keys((badFields.json.fields ?? {}) as object).sort(), ["telegram", "vk"]) && stored() === before, JSON.stringify(badFields.json));
  const dupReply = await post({ version, items: [{ platform: "vk", url: "vk.com/a1" }, { platform: "vk", url: "vk.com/b2" }] });
  check("повтор платформы — 400, ничего не записано", dupReply.status === 400 && stored() === before);

  const page0 = mainOf((await request("GET", "/contacts", undefined, false)).body);
  const socials0 = sectionOf(page0, "contacts-socials-heading");
  check("«Мы в соцсетях»: точный заголовок и подзаголовок; одна ссылка «ВКонтакте →» (не «VK»); карточка по ширине содержимого", socials0.includes("Мы в соцсетях") && socials0.includes("Новости, события и специальные предложения отеля.") && socials0.includes("ВКонтакте") && !/>\s*VK\s*</.test(socials0) && socials0.includes("→") && socials0.includes("md:w-fit"));

  const saved = await post({ version, items: [{ platform: "telegram", url: "t.me/panorama_news" }, { platform: "vk", url: "vk.com/panorama_hotel" }, { platform: "rutube", url: "rutube.ru/channel/777" }] });
  check("сохранение — 200: список в присланном порядке, версия растёт", saved.status === 200 && same((saved.json.items as { platform: string }[]).map((i) => i.platform), ["telegram", "vk", "rutube"]) && saved.json.version !== version, `${saved.status} ${JSON.stringify(saved.json)}`);
  const staleVersion = version;
  version = saved.json.version as string;
  const page1 = await request("GET", "/contacts", undefined, false);
  const socials1 = sectionOf(mainOf(page1.body), "contacts-socials-heading");
  const order = ["Telegram", "ВКонтакте", "Rutube"].map((label) => socials1.indexOf(label));
  check("страница: ссылки в порядке владельца, с названиями платформ, каждая «[значок] Название →» и открывается в новой вкладке", order.every((n) => n > 0) && order[0]! < order[1]! && order[1]! < order[2]! && count(socials1, 'target="_blank"') === 3 && count(socials1, "→") >= 3 && count(socials1, "<svg") === 3);
  check("на мобильном ссылки вертикально и на всю ширину, с sm — рядом с переносом", socials1.includes("flex-col") && socials1.includes("sm:flex-row") && socials1.includes("sm:flex-wrap") && socials1.includes("w-full"));
  check("канал Telegram в соцсетях и личный Telegram для связи — разные записи: личный не изменился", db.prepare("SELECT telegram FROM hotel_contacts").pluck().get() === telegramBefore && count(mainOf(page1.body), "t.me/panorama_news") === 1);
  const home = (await request("GET", "/", undefined, false)).body;
  check("подвал: значки соцсетей из общего списка (по одному на сеть, с подписью-назначением), мессенджеры для связи остались", ["https://t.me/panorama_news", "https://vk.com/panorama_hotel", "https://rutube.ru/channel/777"].every((u) => home.includes(u)) && home.includes("страница отеля"));

  const stale = await post({ version: staleVersion, items: [] });
  check("устаревшая версия — 409 stale, список не перезаписан, в ответе актуальный список и версия", stale.status === 409 && stale.json.error === "stale" && (stale.json.items as unknown[]).length === 3 && stale.json.version === version && stored() === JSON.stringify(readSocialLinks(db)));
  const overwrite = await post({ version: stale.json.version, items: [{ platform: "vk", url: "vk.com/panorama_hotel" }] });
  check("после «устарело» владелец может заменить список своим по актуальной версии (версия проверяется, не обходится)", overwrite.status === 200 && readSocialLinks(db).items.length === 1);
  version = overwrite.json.version as string;
  await checkSocialRace(db, version);
  version = readSocialLinks(db).version;

  const adminPage = await request("GET", "/admin/contacts");
  // Число записей — фактическое: после гонки выше в списке их две, «1 из 6» было устаревшим ожиданием, не ошибкой продукта
  const socialCount = readSocialLinks(db).items.length;
  check("админка: блок «Социальные сети» с текущим числом записей и кнопкой «Сохранить соцсети»", socialCount >= 1 && adminPage.body.includes("Социальные сети") && adminPage.body.includes("Сохранить соцсети") && adminPage.body.includes(`${socialCount} из 6`));

  const cleared = await post({ version, items: [] });
  const pageEmpty = await request("GET", "/contacts", undefined, false);
  check("пустой список — секция «Мы в соцсетях» полностью скрыта, значков соцсетей в подвале нет", cleared.status === 200 && !pageEmpty.body.includes("contacts-socials-heading") && !pageEmpty.body.includes("Мы в соцсетях") && !pageEmpty.body.includes("vk.com/panorama_hotel"));
  const reopenCheck = readSocialLinks(db);
  check("очищенный список не восстанавливается из прежнего поля VK при следующих запросах", reopenCheck.items.length === 0 && ((db.prepare("SELECT vk_url FROM hotel_contacts").pluck().get() as string | null) ?? "") !== "");
  const final = await post({ version: reopenCheck.version, items: [{ platform: "vk", url: "vk.com/panorama_hotel" }] });
  check("соцсеть можно добавить снова", final.status === 200 && readSocialLinks(db).items.length === 1);
}

// ── 8. Исходники ────────────────────────────────────────────────────────────────────────────────────────────────
function checkSource(): void {
  console.log("\n8. Исходники: связи, изоляция карты, подписи, зависимости:");
  const src = (file: string) => fs.readFileSync(file, "utf-8");
  const map = src("components/map/yandexLeaflet.ts");
  check("изоляция слоёв карты сохранена (карта и кнопки ниже шапки и меню)", /container\.style\.isolation\s*=\s*"isolate"/.test(map));
  check("режим страницы и отчёт о тайлах — необязательные: прежние карты (главная, About, выбор точки в админке) их не включают", ["components/landing/LocationLeafletMap.tsx", "components/admin/contacts/LocationPickerMap.tsx"].every((f) => !/pageScroll|onTileStatus/.test(src(f))) && /pageScroll:\s*true/.test(src("components/contacts/ContactsLeafletMap.tsx")));
  check("страница: раздел можно выключить (`isSectionAvailable` → notFound), флаг страницы включён, файл страницы есть", /isSectionAvailable\("contacts"\)/.test(src("app/(site)/contacts/page.tsx")) && /notFound\(\)/.test(src("app/(site)/contacts/page.tsx")) && /contacts:\s*true/.test(src("lib/sitePages.ts")) && fs.existsSync("app/(site)/contacts/page.tsx"));
  check("реестра страниц второго нет: ссылки проверяют существующий `isSectionPageAvailable`", /isSectionPageAvailable\("contacts"\)/.test(src("app/(site)/about/page.tsx")) && /isSectionPageAvailable\("contacts"\)/.test(src("lib/sitePages.ts")));

  const adminFiles = ["components/admin/contacts/HotelContactsEditor.tsx", "components/admin/contacts/LocationPicker.tsx", "components/admin/contacts/DepartmentContactDialog.tsx", "components/admin/contacts/DepartmentContactsSection.tsx"];
  const technical = adminFiles.filter((f) => /(^|[\s"'`(«])\/(about|contacts)(?![\w/-])/.test(src(f).replace(/\/\/.*$/gm, "").replace(/\/\*[\s\S]*?\*\//g, "")));
  check("подписи админки без технических адресов /about и /contacts", technical.length === 0, technical.join(", "));
  check("в подписях точки — «на главной странице, странице «Об отеле» и в «Контактах»»", src("components/admin/contacts/HotelContactsEditor.tsx").includes("главной странице, странице «Об отеле» и в «Контактах»"));

  const section = src("components/admin/contacts/DepartmentContactsSection.tsx") + src("components/admin/contacts/DepartmentContactDialog.tsx");
  const code = section.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
  check("операции со списком не обновляют страницу целиком (`router.refresh`/`useRouter` нет в коде): несохранённая основная форма не сбрасывается", !/router\.refresh|useRouter/.test(code));
  check("основная форма сбрасывается по версии записи, а не по идентичности объекта", /saved\.updatedAt !== initial\.updatedAt/.test(src("components/admin/contacts/HotelContactsEditor.tsx")) && !/saved !== initial/.test(src("components/admin/contacts/HotelContactsEditor.tsx")));
  check("после отказа порядок возвращается к сохранённому (`pending` снимается в finally), а окно оставляет введённое", /finally\s*\{[^}]*setPending\(null\)/.test(src("components/admin/contacts/DepartmentContactsSection.tsx")) && /Порядок не сохранён/.test(section));

  const point = src("components/admin/contacts/LocationPicker.tsx");
  check("карта в админке: «Изменить точку», «Сохранить точку», «Отмена»; текст режима; клик вне режима не ставит метку", ["Изменить точку", "Сохранить точку", "Отмена", "Нажмите на карте новое расположение отеля."].every((t) => point.includes(t)) && /if \(!latest\.current\.interactive\) return;/.test(src("components/admin/contacts/LocationPickerMap.tsx")));
  check("«Проверить сохранённую точку на Яндекс Картах» остаётся и берёт сохранённую точку; «Убрать точку» — с подтверждением", point.includes("Проверить сохранённую точку на Яндекс Картах") && /coordinatesMapUrl\(saved\)/.test(point) && /window\.confirm\([^)]*Убрать точку/.test(point));
  const editor = src("components/admin/contacts/HotelContactsEditor.tsx");
  check("основная форма: нет поля «Район», нет страницы ВКонтакте, точка не входит в тело формы; точка пишется отдельным запросом", !/Район|vkUrl|\.district|district:/.test(editor.replace(/\/\/.*$/gm, "").replace(/\/\*[\s\S]*?\*\//g, "")) && /hotel-contacts\/point/.test(editor) && /formOf\(values\)/.test(editor));
  check("новые ручки (соцсети, точка) проверяют вход и Origin сайта; запись соцсетей и точки — POST", ["app/api/admin/hotel-social-links/route.ts", "app/api/admin/hotel-contacts/point/route.ts"].every((f) => /requireSession\(\)/.test(src(f)) && /isSameOrigin\(request\)/.test(src(f)) && /export async function POST/.test(src(f))));
  const hotelDb = src("lib/db/hotelContacts.ts");
  check("колонку vk_url читает только перенос в соцсети и вставка первой строки: ни COLUMNS чтения, ни запись формы её не содержат", !/COLUMNS[^=]*=\s*\[[^\]]*vk_url/.test(hotelDb) && !/EDIT_COLUMNS[^=]*=\s*\[[^\]]*vk_url/.test(hotelDb));
  const pkg = src("package.json");
  check("иконок соцсетей — шесть встроенных SVG, библиотек иконок не подключено", !/simple-icons|react-icons|lucide|fontawesome|@heroicons/i.test(pkg) && /MaxIcon|OkIcon|YouTubeIcon|RutubeIcon/.test(src("components/landing/SocialIcons.tsx")));
  const server = ["lib/db/hotelDepartmentContacts.ts", "lib/db/departmentContactReferences.ts", "lib/hotelDepartmentContacts.ts", "lib/departmentChannels.ts", "lib/departmentContactFields.ts"].map(src).join("\n");
  check("контакты не зависят от разделов-потребителей: слов `restaurant`/таблиц ресторана в коде записи нет (кроме примера в комментарии)", !/restaurant_|FROM restaurant|from "@\/lib\/restaurant|from "@\/components\/restaurant/.test(server.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "")));
  check("модуль записи не импортирует `@/lib/db` (соединение — параметр)", !/from "@\/lib\/db"/.test(src("lib/db/hotelDepartmentContacts.ts") + src("lib/db/departmentContactReferences.ts")));
  check("схема: AUTOINCREMENT, ограничение «телефон или почта», версия списка", /id\s+INTEGER PRIMARY KEY AUTOINCREMENT[\s\S]*?hotel_department_contacts|CREATE TABLE IF NOT EXISTS hotel_department_contacts \(\s*id\s+INTEGER PRIMARY KEY AUTOINCREMENT/.test(src("lib/db/schema.sql")) && /CHECK \(phone IS NOT NULL OR email IS NOT NULL\)/.test(src("lib/db/schema.sql")));
}

// ── Запуск ──────────────────────────────────────────────────────────────────────────────────────────────────────
/** `--only=social-race`: только гонка «Заменить сохранённый список моим» на своей базе и своём dev-сервере */
async function onlySocialRace(): Promise<void> {
  const webDb = freshDb("web", true);
  console.log("Сервер проверки (next dev на временной базе)…");
  await startServer(webDb);
  const db = open(webDb);
  try {
    const login = await request("POST", "/api/admin/auth/login", ADMIN);
    check("вход в админку", login.status === 200 && cookie !== "", String(login.status));
    await checkSocialRace(db, readSocialLinks(db).version);
  } finally {
    db.close();
  }
}

async function main(): Promise<void> {
  try {
    if (arg("only") === "social-race") {
      await onlySocialRace();
      return;
    }
    checkFields();
    checkChannels();
    checkView();
    checkTiles();
    checkWrites();
    checkSocialFields();
    await checkSocialStore();
    await checkRaces();
    await checkUpgrade();
    checkSource();

    const webDb = freshDb("web", true);
    console.log("\nСервер проверки (next dev на временной базе)…");
    await startServer(webDb);
    await checkHttp(webDb);
  } catch (error) {
    failures.push(error instanceof Error ? error.message : String(error));
    console.error(error);
  } finally {
    stopServer();
    // Журнал сервера — только если что-то упало: ошибки сервера видны рядом с провалом
    if (failures.length > 0) console.error(`\n--- журнал сервера (хвост) ---\n${serverLog.slice(-2500)}`);
    fs.rmSync(WORK, { recursive: true, force: true });
  }
  if (failures.length > 0) {
    console.error(`\nПровалов: ${failures.length}`);
    for (const f of failures) console.error(`  - ${f}`);
    process.exit(1);
  }
  console.log("\nВсе проверки прошли.");
}

void main();
