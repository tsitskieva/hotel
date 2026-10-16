import { spawn, spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import Database from "better-sqlite3";
import ts from "typescript";
import { hotelContactsSeed, siteConfig } from "@/config/site.config";
import { readHotelContactsRow, rowToHotelContacts } from "@/lib/db/hotelContacts";
import { HotelContactsHandoffRefusal, handoffHotelContacts } from "@/lib/db/hotelContactsHandoff";
import {
  parseCoordinates,
  parseHotelEmail,
  parseHotelPhone,
  parseTelegram,
  parseWhatsapp,
  parseYandexPlaceUrl,
} from "@/lib/hotelContactFields";
import { coordinatesMapUrl, hotelMapUrl, hotelMessengerLinks } from "@/lib/hotelContactLinks";
import { parseSocialUrl } from "@/lib/socialLinkFields";
import type { HotelContacts, HotelContactsSeed } from "@/types";

/**
 * Контакты и расположение отеля в базе (таблица hotel_contacts): перенос из конфига
 * (lib/db/hotelContactsHandoff.ts), чтение сайтом (getHotelContacts) и граница с браузером.
 *
 *   npm run check:contacts                                # источник — data/hotel.db
 *   DATABASE_PATH=/путь/base.db npm run check:contacts    # другая существующая база
 *
 * На копиях во временной папке ОС (РАБОЧАЯ БАЗА ТОЛЬКО ЧИТАЕТСЯ), писем нет. База поднимается тем
 * же `scripts/ensure-admin.ts`, что при выкладке; код сайта — в дочернем процессе (`tsx`).
 * Ожидания — от исходных значений конфига, посчитанные здесь независимо от кода переноса: что сайт
 * показывал до переноса, то он показывает и после.
 *
 * Проверяет:
 * 1. новая база и база «как на сервере до переноса» — строка как в конфиге, метка есть, остальная
 *    база не меняется; повторное открытие ничего не пишет; восемь открытий разом — одна строка;
 * 2. Telegram или WhatsApp в двух местах конфига по-разному — отказ без следов; одно имя в разном
 *    написании — одно значение; незнакомая сеть — отказ;
 * 3. необязательные каналы и ссылка на карточку отсутствуют — NULL, на сайте их нет, ссылка на
 *    карту строится из точки;
 * 4. правки владельца в базе повторный запуск не перетирает; потерянная метка: строка как в
 *    конфиге — метка восстанавливается, правленая — ничего не пишется;
 * 5. сайт читает базу: подвал, «Расположение» (адрес, точка карты, ссылки), реквизиты (фактический
 *    адрес — из базы, юридический — из legal, не меняется);
 * 6. в конфиге сайта полей контактов нет, а hotelContactsSeed импортирует только перенос;
 * 7. в браузер уходят только публичные поля: getHotelContacts() — ровно поля HotelContacts,
 *    HotelContactsProvider получает только его результат;
 * 8. проверка полей: телефон, почта, Telegram, WhatsApp, VK, ссылка на Яндекс Карты, координаты.
 *
 * Падение — код 1. Обязательна при правке lib/hotelContacts.ts, lib/db/hotelContacts.ts,
 * lib/db/hotelContactsHandoff.ts, lib/hotelContactFields.ts, lib/hotelContactLinks.ts,
 * HotelContactsProvider и hotelContactsSeed в конфиге.
 */

const SOURCE = path.resolve(process.env.DATABASE_PATH ?? path.join("data", "hotel.db"));
const WORK_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "panorama-contacts-check-"));
const TSX = path.join(process.cwd(), "node_modules", ".bin", "tsx");
const SEED = hotelContactsSeed;

const failures: string[] = [];

function check(name: string, ok: boolean, detail = ""): void {
  console.log(`  ${ok ? "✓" : "✗"} ${name}${ok || !detail ? "" : ` — ${detail}`}`);
  if (!ok) failures.push(detail ? `${name}: ${detail}` : name);
}

let copies = 0;
function copy(from: string, label: string): string {
  const to = path.join(WORK_DIR, `${String(++copies).padStart(2, "0")}-${label}.db`);
  const db = new Database(from, { readonly: true, fileMustExist: true });
  try {
    fs.writeFileSync(to, db.serialize());
  } finally {
    db.close();
  }
  return to;
}

function withDb<T>(dbPath: string, work: (db: Database.Database) => T): T {
  const db = new Database(dbPath, { fileMustExist: true });
  try {
    return work(db);
  } finally {
    db.close();
  }
}

const exec = (dbPath: string, sql: string) => withDb(dbPath, (db) => db.exec(sql));

const initEnv = (dbPath: string) => ({
  ...process.env,
  DATABASE_PATH: dbPath,
  ADMIN_EMAIL: "contacts-check@example.com",
  ADMIN_PASSWORD: randomBytes(12).toString("hex"),
});

/** Поднять базу, как при выкладке (`db:ensure-admin`) */
function init(dbPath: string): { code: number; out: string } {
  const result = spawnSync(TSX, ["scripts/ensure-admin.ts"], { encoding: "utf-8", env: initEnv(dbPath) });
  return { code: result.status ?? 1, out: `${result.stdout}${result.stderr}` };
}

function initAsync(dbPath: string): Promise<{ code: number; out: string }> {
  return new Promise((resolve) => {
    const child = spawn(TSX, ["scripts/ensure-admin.ts"], { env: initEnv(dbPath) });
    let out = "";
    child.stdout.on("data", (chunk) => (out += chunk));
    child.stderr.on("data", (chunk) => (out += chunk));
    child.on("close", (code) => resolve({ code: code ?? 1, out }));
  });
}

/**
 * Код сайта в дочернем процессе на этой базе. `body` — тело async-функции, где доступны React,
 * render (renderToStaticMarkup) и модули сайта; что вернёт, приходит JSON'ом
 */
function site<T>(dbPath: string, body: string): T {
  const code = `(async () => {
    const React = await import("react");
    const { renderToStaticMarkup: render } = await import("react-dom/server");
    const { getHotelContacts } = await import("@/lib/hotelContacts");
    const { HotelContactsProvider } = await import("@/components/layout/HotelContactsProvider");
    const { Location } = await import("@/components/landing/Location");
    const { Footer } = await import("@/components/landing/Footer");
    const { legalGroups } = await import("@/lib/legal");
    const { siteConfig } = await import("@/config/site.config");
    const result = await (async () => { ${body} })();
    process.stdout.write("\\n@@" + JSON.stringify(result ?? null));
  })().catch((e) => { console.error(e); process.exit(1); })`;
  const result = spawnSync(TSX, ["-e", code], { encoding: "utf-8", env: { ...process.env, DATABASE_PATH: dbPath } });
  if (result.status !== 0) throw new Error(`код сайта упал: ${result.stderr.slice(-800)}`);
  return JSON.parse(result.stdout.slice(result.stdout.lastIndexOf("@@") + 2)) as T;
}

/** Вся база: каждая строка каждой таблицы, кроме перечисленных */
function fingerprint(dbPath: string, except: string[] = []): string {
  return withDb(dbPath, (db) => {
    const tables = (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all() as { name: string }[])
      .map((t) => t.name)
      .filter((t) => !except.includes(t));
    return createHash("sha1")
      .update(JSON.stringify(tables.map((t) => [t, db.prepare(`SELECT * FROM "${t}" ORDER BY rowid`).raw().all()])))
      .digest("hex");
  });
}

/** Прочие метки legacy_handoff — перенос контактов их не трогает */
const otherMarkers = (dbPath: string) =>
  withDb(dbPath, (db) => db.prepare("SELECT key, value, updated_at FROM legacy_handoff WHERE key <> 'hotel_contacts' ORDER BY key").all());

const marker = (dbPath: string) =>
  withDb(dbPath, (db) => db.prepare("SELECT value FROM legacy_handoff WHERE key = 'hotel_contacts'").pluck().get() as string | undefined);

const contactsOf = (dbPath: string): HotelContacts | null =>
  withDb(dbPath, (db) => {
    const row = readHotelContactsRow(db);
    return row ? rowToHotelContacts(row) : null;
  });

const rowCount = (dbPath: string) => withDb(dbPath, (db) => db.prepare("SELECT COUNT(*) FROM hotel_contacts").pluck().get() as number);

/** Как на сервере до этого кода: таблицы и метки ещё нет */
function beforeHandoff(dbPath: string): void {
  exec(dbPath, "DROP TABLE IF EXISTS hotel_contacts; DELETE FROM legacy_handoff WHERE key = 'hotel_contacts';");
}

/**
 * Что сайт показывал до переноса — из исходных значений, без кода переноса: Telegram без «@»,
 * WhatsApp — номер из ссылки wa.me, ссылка на карту — бывший mapUrl
 */
function expectedFrom(seed: HotelContactsSeed): HotelContacts {
  const social = (label: string) => seed.footerSocials.find((s) => s.label === label)?.href ?? null;
  const wa = social("WhatsApp");
  return {
    phone: seed.contact.phone,
    email: seed.contact.email,
    telegram: seed.contact.telegram ? seed.contact.telegram.replace(/^@/, "") : null,
    whatsapp: wa ? `+${wa.replace(/\D/g, "")}` : null,
    address: seed.location.address,
    coordinates: seed.location.coordinates,
    yandexPlaceUrl: seed.location.mapUrl || null,
  };
}
const EXPECTED = expectedFrom(SEED);

/** Перенос в этом процессе на копии, с другим источником; исключение — как его увидит открытие базы */
function runHandoff(dbPath: string, seed: HotelContactsSeed): { error: Error | null; out: string[] } {
  const out: string[] = [];
  const original = { info: console.info, error: console.error };
  console.info = (...args: unknown[]) => out.push(args.join(" "));
  console.error = (...args: unknown[]) => out.push(args.join(" "));
  try {
    withDb(dbPath, (db) => handoffHotelContacts(db, seed));
    return { error: null, out };
  } catch (error) {
    return { error: error as Error, out };
  } finally {
    Object.assign(console, original);
  }
}

// ———————————————————————————————————————————— 1. перенос

/** Готовая база в состоянии «до переноса»: всё остальное уже поднято этим кодом */
function preparedBeforeHandoff(label: string): string {
  const dbPath = copy(SOURCE, label);
  const first = init(dbPath);
  if (first.code !== 0) throw new Error(`копия не поднялась: ${first.out.slice(-500)}`);
  beforeHandoff(dbPath);
  return dbPath;
}

function checkFresh(): void {
  console.log("\n1. Перенос на новой базе:");
  const freshPath = path.join(WORK_DIR, "fresh", "data", "hotel.db");
  const made = init(freshPath);
  check("первый запуск без ошибок", made.code === 0 && !made.out.includes("[contacts] метки"), made.out.slice(-400));
  check("строка — как в конфиге (тот же вид телефона, Telegram без «@», WhatsApp из ссылки, карточка из mapUrl)", isDeepStrictEqual(contactsOf(freshPath), EXPECTED), JSON.stringify(contactsOf(freshPath)));
  check("метка переноса стоит", marker(freshPath) !== undefined);
  check("в журнал — строка о переносе", made.out.includes("[contacts] контакты и расположение отеля перенесены"));
}

function checkServerLike(): string {
  console.log("\nПеренос на базе «как на сервере до переноса» (копия рабочей базы, без таблицы и метки):");
  const dbPath = preparedBeforeHandoff("server");
  const rest = fingerprint(dbPath, ["legacy_handoff", "hotel_contacts"]);
  const markers = otherMarkers(dbPath);
  const result = init(dbPath);
  check("открытие без ошибок", result.code === 0, result.out.slice(-400));
  check("строка — как в конфиге", isDeepStrictEqual(contactsOf(dbPath), EXPECTED), JSON.stringify(contactsOf(dbPath)));
  check("метка переноса стоит", marker(dbPath) !== undefined);
  check("остальная база не изменилась", fingerprint(dbPath, ["legacy_handoff", "hotel_contacts"]) === rest);
  check("прочие метки legacy_handoff не тронуты", isDeepStrictEqual(otherMarkers(dbPath), markers));

  const whole = fingerprint(dbPath);
  const again = init(dbPath);
  check("повторное открытие ничего не пишет", again.code === 0 && fingerprint(dbPath) === whole && !again.out.includes("[contacts]"), again.out.slice(-300));
  return dbPath;
}

async function checkParallel(): Promise<void> {
  const dbPath = preparedBeforeHandoff("parallel");
  const results = await Promise.all(Array.from({ length: 8 }, () => initAsync(dbPath)));
  const failed = results.filter((r) => r.code !== 0);
  check("восемь открытий разом: все без ошибок", failed.length === 0, failed[0]?.out.slice(-400));
  check(
    "восемь открытий разом: одна строка, как в конфиге, перенос один",
    rowCount(dbPath) === 1 &&
      isDeepStrictEqual(contactsOf(dbPath), EXPECTED) &&
      results.filter((r) => r.out.includes("[contacts] контакты и расположение отеля перенесены")).length === 1
  );
}

// ———————————————————————————————————————————— 2. противоречия в конфиге

function checkRefusals(): void {
  console.log("\n2. Противоречия в конфиге:");
  const cases: { name: string; seed: HotelContactsSeed; mention: string }[] = [
    {
      name: "Telegram в contact и footerSocials разный",
      seed: { ...SEED, contact: { ...SEED.contact, telegram: "@other_hotel" } },
      mention: "Telegram",
    },
    {
      name: "WhatsApp в contact и footerSocials разный",
      seed: { ...SEED, contact: { ...SEED.contact, whatsapp: "+7 900 111 22 33" } },
      mention: "WhatsApp",
    },
    {
      name: "сеть, которую перенос не знает (пропала бы с сайта)",
      seed: { ...SEED, footerSocials: [...SEED.footerSocials, { label: "Instagram", href: "https://instagram.com/x" }] },
      mention: "Instagram",
    },
    {
      name: "ссылка-приглашение вместо имени Telegram",
      seed: { ...SEED, contact: { ...SEED.contact, telegram: "" }, footerSocials: [{ label: "Telegram", href: "https://t.me/+AbCdEf" }] },
      mention: "Telegram",
    },
  ];
  for (const testCase of cases) {
    const dbPath = preparedBeforeHandoff("refusal");
    withDb(dbPath, (db) => db.exec(fs.readFileSync(path.join("lib", "db", "schema.sql"), "utf-8")));
    const before = fingerprint(dbPath);
    const { error } = runHandoff(dbPath, testCase.seed);
    check(
      `${testCase.name} — отказ с понятной причиной, ничего не записано`,
      error instanceof HotelContactsHandoffRefusal && error.message.includes(testCase.mention) && fingerprint(dbPath) === before,
      error ? error.message : "перенос прошёл"
    );
  }

  const dbPath = preparedBeforeHandoff("same-telegram");
  withDb(dbPath, (db) => db.exec(fs.readFileSync(path.join("lib", "db", "schema.sql"), "utf-8")));
  const same = runHandoff(dbPath, {
    ...SEED,
    contact: { ...SEED.contact, telegram: "@Panorama_Hotel", whatsapp: "8 (900) 000-00-00" },
  });
  const stored = contactsOf(dbPath);
  check(
    "одно имя Telegram и один номер WhatsApp в разном написании — одно значение",
    same.error === null && stored?.telegram === "Panorama_Hotel" && stored?.whatsapp === "+79000000000",
    same.error?.message ?? JSON.stringify(stored)
  );
}

// ———————————————————————————————————————————— 3. отсутствующие каналы

function checkOptional(): void {
  console.log("\n3. Необязательные каналы:");
  const seed: HotelContactsSeed = {
    ...SEED,
    contact: { ...SEED.contact, telegram: "" },
    footerSocials: [],
    location: { ...SEED.location, mapUrl: "" },
  };
  const dbPath = preparedBeforeHandoff("optional");
  withDb(dbPath, (db) => db.exec(fs.readFileSync(path.join("lib", "db", "schema.sql"), "utf-8")));
  const { error } = runHandoff(dbPath, seed);
  const row = withDb(dbPath, (db) => readHotelContactsRow(db));
  check(
    "пустые Telegram, WhatsApp, VK и карточка — NULL, а не пустые строки",
    error === null && row?.telegram === null && row?.whatsapp === null && withDb(dbPath, (db) => db.prepare("SELECT vk_url FROM hotel_contacts WHERE id = 1").pluck().get()) === null && row?.yandex_place_url === null,
    error?.message ?? JSON.stringify(row)
  );
  const contacts = contactsOf(dbPath)!;
  check("мессенджеров на сайте нет", hotelMessengerLinks(contacts).length === 0);
  check("без карточки ссылка на карту ведёт на точку", hotelMapUrl(contacts) === coordinatesMapUrl(SEED.location.coordinates));
  check("без точки и карточки ссылки на карту нет", hotelMapUrl({ coordinates: null, yandexPlaceUrl: null }) === null);

  // Соцсети отеля — отдельный список: перенос прежнего VK уже положил в него страницу из копии базы. «Без каналов» — пустой список
  withDb(dbPath, (db) => db.exec("DELETE FROM hotel_social_links"));
  const markup = site<string>(dbPath, `return render(React.createElement(Footer));`);
  check(
    "подвал без каналов и соцсетей: нет ссылок Telegram, WhatsApp, VK; адрес ведёт на точку",
    !/t\.me|wa\.me|vk\.com/.test(markup) && markup.includes(coordinatesMapUrl(SEED.location.coordinates).replace(/&/g, "&amp;"))
  );
}

// ———————————————————————————————————————————— 4. правки владельца и потерянная метка

const OWNER = {
  phone: "+7 900 111 22 33",
  street: "ул. Новая, 1",
  lat: 43.0,
  lng: 47.6,
};

function ownerEdit(dbPath: string): void {
  exec(
    dbPath,
    `UPDATE hotel_contacts SET phone = '${OWNER.phone}', telegram = NULL, address_street = '${OWNER.street}',
       latitude = ${OWNER.lat}, longitude = ${OWNER.lng}, yandex_place_url = NULL, updated_at = datetime('now')`
  );
}

function checkOwner(serverPath: string): string {
  console.log("\n4. Правки владельца и метка:");
  const dbPath = copy(serverPath, "owner");
  ownerEdit(dbPath);
  const edited = contactsOf(dbPath);
  const result = init(dbPath);
  check("повторный запуск не перетирает правки владельца конфигом", result.code === 0 && isDeepStrictEqual(contactsOf(dbPath), edited));

  const lost = copy(dbPath, "owner-lost-marker");
  exec(lost, "DELETE FROM legacy_handoff WHERE key = 'hotel_contacts'");
  const before = fingerprint(lost);
  const lostRun = init(lost);
  check(
    "метка потеряна, строка правлена владельцем — ничего не пишется, сайт работает, в журнале ошибка",
    lostRun.code === 0 && fingerprint(lost) === before && lostRun.out.includes("[contacts] метки переноса контактов нет"),
    lostRun.out.slice(-400)
  );

  const restored = copy(serverPath, "restored-marker");
  exec(restored, "DELETE FROM legacy_handoff WHERE key = 'hotel_contacts'");
  const restoredRow = contactsOf(restored);
  const restoredRun = init(restored);
  const value = marker(restored);
  check(
    "метка потеряна, строка как в конфиге — метка восстановлена, строка та же",
    restoredRun.code === 0 && value !== undefined && JSON.parse(value).restored === true && isDeepStrictEqual(contactsOf(restored), restoredRow),
    restoredRun.out.slice(-300)
  );
  return dbPath;
}

// ———————————————————————————————————————————— 5. сайт читает базу

function checkSiteReadsDb(serverPath: string, ownerPath: string): void {
  console.log("\n5. Сайт читает контакты из базы:");
  const legal = siteConfig.legal;
  const factual = (groups: { heading: string; rows: { label: string; value: string }[] }[], label: string) =>
    groups.find((g) => g.heading === "Адреса")?.rows.find((r) => r.label === label)?.value;

  const original = site<{ groups: { heading: string; rows: { label: string; value: string }[] }[] }>(
    serverPath,
    `return { groups: legalGroups(siteConfig.legal) };`
  );
  check(
    "реквизиты: фактический адрес — полный почтовый адрес отеля",
    factual(original.groups, "Фактический адрес") === "367003, Махачкала, ул. Ирчи Казака, 41",
    JSON.stringify(original.groups)
  );
  check("реквизиты: юридический адрес — из legal", factual(original.groups, "Юридический адрес") === legal?.legalAddress);

  const owner = site<{ groups: { heading: string; rows: { label: string; value: string }[] }[]; markup: string; center: unknown }>(
    ownerPath,
    `const contacts = getHotelContacts();
     const markup = render(React.createElement(HotelContactsProvider, { contacts },
       React.createElement(Location, { tilesApiKey: "check" }), React.createElement(Footer)));
     return { groups: legalGroups(siteConfig.legal), markup, center: contacts.coordinates };`
  );
  check(
    "реквизиты после правки: фактический адрес новый, юридический прежний",
    factual(owner.groups, "Фактический адрес") === `367003, Махачкала, ${OWNER.street}` &&
      factual(owner.groups, "Юридический адрес") === legal?.legalAddress
  );
  const pointUrl = coordinatesMapUrl({ lat: OWNER.lat, lng: OWNER.lng }).replace(/&/g, "&amp;");
  check(
    "«Расположение» и подвал: адрес, телефон и ссылка на карту — из базы; Telegram снят",
    owner.markup.includes(OWNER.street) &&
      owner.markup.includes(`href="tel:+79001112233"`) &&
      owner.markup.includes(`href="${pointUrl}"`) &&
      !owner.markup.includes("yandex.ru/maps/-/") &&
      !owner.markup.includes("t.me/")
  );
  check("точка карты на главной — из базы", isDeepStrictEqual(owner.center, { lat: OWNER.lat, lng: OWNER.lng }));
}

// ———————————————————————————————————————————— 6–7. один источник и граница с браузером

/** Все .ts/.tsx файлы приложения */
function sourceFiles(): string[] {
  const roots = ["app", "components", "lib", "config", "types"];
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (/\.tsx?$/.test(entry.name)) files.push(full);
    }
  };
  roots.forEach(walk);
  return files;
}

function checkSingleSource(): void {
  console.log("\n6. Один источник контактов:");
  check(
    "в конфиге сайта нет полей контактов (contact, location.address/coordinates/mapUrl, footer.socials)",
    !("contact" in siteConfig) &&
      !["address", "coordinates", "mapUrl"].some((key) => key in siteConfig.location) &&
      !("socials" in siteConfig.footer)
  );

  // По синтаксическому дереву, а не по тексту: комментарии и строки не мешают
  const importers: string[] = [];
  const providerProps: string[] = [];
  for (const file of sourceFiles()) {
    const source = ts.createSourceFile(file, fs.readFileSync(file, "utf-8"), ts.ScriptTarget.Latest, true, file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
    const visit = (node: ts.Node): void => {
      if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier) && /config\/site\.config$/.test(node.moduleSpecifier.text)) {
        const bindings = node.importClause?.namedBindings;
        const named = bindings && ts.isNamedImports(bindings) && bindings.elements.some((e) => (e.propertyName ?? e.name).text === "hotelContactsSeed");
        const namespace = bindings && ts.isNamespaceImport(bindings);
        if (named || namespace) importers.push(file);
      }
      if ((ts.isJsxSelfClosingElement(node) || ts.isJsxOpeningElement(node)) && node.tagName.getText(source) === "HotelContactsProvider") {
        for (const attribute of node.attributes.properties) {
          if (ts.isJsxAttribute(attribute) && attribute.name.getText(source) === "contacts") {
            const value = attribute.initializer && ts.isJsxExpression(attribute.initializer) ? attribute.initializer.expression : undefined;
            const ok = value !== undefined && ts.isCallExpression(value) && value.expression.getText(source) === "getHotelContacts" && value.arguments.length === 0;
            providerProps.push(`${file}:${ok ? "ok" : value?.getText(source) ?? "?"}`);
          }
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
  check(
    "hotelContactsSeed импортирует только перенос",
    isDeepStrictEqual(importers, [path.join("lib", "db", "hotelContactsHandoff.ts")]),
    importers.join(", ")
  );

  console.log("\n7. Граница с браузером:");
  check(
    "HotelContactsProvider получает только getHotelContacts() — layout сайта и корневая 404",
    providerProps.length >= 2 && providerProps.every((p) => p.endsWith(":ok")),
    providerProps.join(", ")
  );
  const keys = site<{ top: string[]; address: string[] }>(
    path.join(WORK_DIR, "fresh", "data", "hotel.db"),
    `const c = getHotelContacts(); return { top: Object.keys(c).sort(), address: Object.keys(c.address).sort() };`
  );
  check(
    "getHotelContacts() — ровно публичные поля, без id и updated_at",
    isDeepStrictEqual(keys.top, ["address", "coordinates", "email", "phone", "telegram", "whatsapp", "yandexPlaceUrl"]) &&
      isDeepStrictEqual(keys.address, ["city", "district", "postalCode", "street"]),
    JSON.stringify(keys)
  );
}

// ———————————————————————————————————————————— 8. проверка полей

function checkFields(): void {
  console.log("\n8. Проверка полей:");
  const value = <T>(r: { ok: true; value: T } | { ok: false; error: string }) => (r.ok ? r.value : `✗${r.error}`);
  const cases: [string, unknown, unknown][] = [
    ["телефон в своём виде", value(parseHotelPhone("8 (900) 000-00-00")), "+7 900 000 00 00"],
    ["иностранный телефон", value(parseHotelPhone("+49 30 1234567")), "+49 30 1234567"],
    ["пустой телефон — ошибка", parseHotelPhone("").ok, false],
    ["почта", value(parseHotelEmail(" info@hotel.ru ")), "info@hotel.ru"],
    ["не почта — ошибка", parseHotelEmail("info@").ok, false],
    ["Telegram «@имя»", value(parseTelegram("@panorama_hotel")), "panorama_hotel"],
    ["Telegram ссылкой", value(parseTelegram("https://t.me/panorama_hotel/")), "panorama_hotel"],
    ["Telegram пусто — канала нет", value(parseTelegram("  ")), null],
    ["Telegram чужой домен — ошибка", parseTelegram("https://evil.example/panorama").ok, false],
    ["WhatsApp ссылкой", value(parseWhatsapp("https://wa.me/79000000000")), "+79000000000"],
    ["WhatsApp номером", value(parseWhatsapp("+7 900 000-00-00")), "+79000000000"],
    ["VK без схемы", value(parseSocialUrl("vk", "vk.com/panorama_hotel")), "https://vk.com/panorama_hotel"],
    ["VK javascript: — ошибка", parseSocialUrl("vk", "javascript:alert(1)").ok, false],
    ["VK чужой домен — ошибка", parseSocialUrl("vk", "https://vk.com.evil.example/x").ok, false],
    ["карточка Яндекс Карт", value(parseYandexPlaceUrl("https://yandex.ru/maps/-/CXqhNZOJ")), "https://yandex.ru/maps/-/CXqhNZOJ"],
    ["карточка javascript: — ошибка", parseYandexPlaceUrl("javascript:alert(1)").ok, false],
    ["карточка не Яндекс — ошибка", parseYandexPlaceUrl("https://maps.example.com/x").ok, false],
    ["точка в пределах", value(parseCoordinates({ lat: -90, lng: 180 })), { lat: -90, lng: 180 }],
    ["широта вне −90…90 — ошибка", parseCoordinates({ lat: 91, lng: 0 }).ok, false],
    ["долгота вне −180…180 — ошибка", parseCoordinates({ lat: 0, lng: -181 }).ok, false],
    ["точка не числом — ошибка", parseCoordinates({ lat: Number.NaN, lng: 0 }).ok, false],
  ];
  const wrong = cases.filter(([, got, want]) => !isDeepStrictEqual(got, want));
  check(`${cases.length} случаев`, wrong.length === 0, wrong.map(([name, got]) => `${name}: ${JSON.stringify(got)}`).join("; "));
}

async function main(): Promise<void> {
  console.log(`Источник: ${SOURCE} (только чтение), копии: ${WORK_DIR}`);
  checkFresh();
  const serverPath = checkServerLike();
  await checkParallel();
  checkRefusals();
  checkOptional();
  const ownerPath = checkOwner(serverPath);
  checkSiteReadsDb(serverPath, ownerPath);
  checkSingleSource();
  checkFields();

  if (failures.length > 0) {
    console.log(`\nПРОВАЛ (${failures.length}). Временная папка оставлена: ${WORK_DIR}`);
    process.exitCode = 1;
  } else {
    console.log("\nВсё в порядке.");
  }
}

void main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => {
    if (process.exitCode !== 1) fs.rmSync(WORK_DIR, { recursive: true, force: true });
  });
