import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import Database from "better-sqlite3";
import { siteConfig } from "@/config/site.config";
import { readHotelContactsForAdmin } from "@/lib/db/hotelContacts";
import { coordinatesMapUrl } from "@/lib/hotelContactLinks";
import type { HotelContacts } from "@/types";

/**
 * Редактор контактов и адреса отеля в админке (PUT /api/admin/hotel-contacts) на собранном сайте.
 *
 *   npm run check:contacts-admin                                # источник — data/hotel.db
 *   DATABASE_PATH=/путь/base.db npm run check:contacts-admin    # другая существующая база
 *
 * Копия базы во временной папке ОС (РАБОЧАЯ БАЗА ТОЛЬКО ЧИТАЕТСЯ) с администратором и демо-бронями,
 * `next build` и `next start` на ней — сборка в свою папку `tmp/contacts-admin-check/next` (её пути
 * уже есть в tsconfig.json), рядом с обычным `npm run dev`, `check:race` и `check:first-run`. Писем
 * нет: MAIL_PREVIEW_DIR во временной папке, SMTP заведомо нерабочий.
 *
 * Проверяет:
 * 1. без входа — 401; страница редактора показывает текущие контакты, полей для ввода координат
 *    нет (точку выбирают на карте);
 * 2. неверные значения (в том числе точка вне диапазона) — 400 с ошибками по полям, лишние
 *    ключи — 400; в обоих случаях ничего не записано;
 * 3. сохранение только адреса и контактов: всё приведено к единому виду, пустые необязательные —
 *    NULL; точка на карте, метка переноса и остальная база не меняются;
 * 4. новые данные сразу видны без новой сборки — и на заранее собранных страницах
 *    (`/legal/details`, 404), и на остальных (`/info/*`, главная, бронирование, номер, заявка);
 *    юридический адрес в реквизитах прежний;
 * 5. сохранение по устаревшей форме — 409, ничего не записано;
 * 6. каналы снимаются и добавляются, ссылка на карточку убирается (ссылка ведёт на точку) и
 *    возвращается — точка при этом не меняется;
 * 8. сохранение только точки: адрес и ссылка на карточку прежние, главная получает новую точку,
 *    без карточки «Построить маршрут» ведёт на новую точку; после перезагрузки точка та же;
 * 7. следующее письмо гостю — с новыми почтой (Ответ на) и телефоном в подписи.
 *
 * Падение — код 1. Обязательна при правке редактора контактов, его ручки и записи
 * (lib/db/hotelContacts.ts, saveHotelContacts в lib/hotelContacts.ts).
 */

const SOURCE = path.resolve(process.env.DATABASE_PATH ?? path.join("data", "hotel.db"));
const WORK_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "panorama-contacts-admin-"));
const DIST_DIR = path.join("tmp", "contacts-admin-check", "next");
const BIN = path.join(process.cwd(), "node_modules", ".bin");
const ADMIN = { email: "contacts-admin@example.com", password: randomBytes(12).toString("hex") };
const DB_PATH = path.join(WORK_DIR, "hotel.db");
const MAIL_DIR = path.join(WORK_DIR, "mail");

const failures: string[] = [];
let server: ChildProcess | null = null;
let serverLog = "";
let port = 0;
let cookie = "";

function check(name: string, ok: boolean, detail = ""): void {
  console.log(`  ${ok ? "✓" : "✗"} ${name}${ok || !detail ? "" : ` — ${detail}`}`);
  if (!ok) failures.push(detail ? `${name}: ${detail}` : name);
}

function env(extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  return {
    ...process.env,
    DATABASE_PATH: DB_PATH,
    ADMIN_EMAIL: ADMIN.email,
    ADMIN_PASSWORD: ADMIN.password,
    SESSION_SECRET: randomBytes(32).toString("base64"),
    ADMIN_EMAIL_TO: "contacts-admin@example.com",
    MAIL_PREVIEW_DIR: MAIL_DIR,
    SMTP_HOST: "smtp.contacts-admin.invalid",
    SMTP_USER: "contacts-admin",
    SMTP_PASS: "contacts-admin",
    BOOKING_MODE: "pending",
    PANORAMA_CHECK_DIST_DIR: DIST_DIR,
    ...extra,
  };
}

function withDb<T>(work: (db: Database.Database) => T): T {
  const db = new Database(DB_PATH, { fileMustExist: true });
  try {
    return work(db);
  } finally {
    db.close();
  }
}

/** Вся база: каждая строка каждой таблицы, кроме перечисленных */
function fingerprint(except: string[] = []): string {
  return withDb((db) => {
    const tables = (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all() as { name: string }[])
      .map((t) => t.name)
      .filter((t) => !except.includes(t));
    return createHash("sha1")
      .update(JSON.stringify(tables.map((t) => [t, db.prepare(`SELECT * FROM "${t}" ORDER BY rowid`).raw().all()])))
      .digest("hex");
  });
}

const admin = () => withDb((db) => readHotelContactsForAdmin(db)!);
const rawRow = () => withDb((db) => db.prepare("SELECT * FROM hotel_contacts WHERE id = 1").get() as Record<string, unknown>);

// ── Сервер ────────────────────────────────────────────────────────────────────

interface Reply {
  status: number;
  body: string;
  json: Record<string, unknown>;
}

function request(method: string, url: string, body?: unknown): Promise<Reply> {
  // Отметка в журнале сервера: если в нём будет ошибка, видно, на каком запросе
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
          ...(cookie ? { cookie } : {}),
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
          // React разделяет соседние куски текста маркерами <!-- --> — для поиска текста они не нужны
          resolve({ status: res.statusCode ?? 0, body: data.replace(/<!-- -->/g, ""), json });
        });
      }
    );
    req.on("error", reject);
    req.end(payload);
  });
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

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

async function startServer(): Promise<void> {
  port = await freePort();
  server = spawn(path.join(BIN, "next"), ["start", "-p", String(port), "-H", "127.0.0.1"], {
    env: env({ PUBLIC_SITE_URL: `http://127.0.0.1:${port}`, NODE_ENV: "production" }),
    detached: true,
  });
  server.stdout?.on("data", (d) => (serverLog += d));
  server.stderr?.on("data", (d) => (serverLog += d));
  const deadline = Date.now() + 90_000;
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

// ── Подготовка ────────────────────────────────────────────────────────────────

function prepare(): void {
  const db = new Database(SOURCE, { readonly: true, fileMustExist: true });
  try {
    fs.writeFileSync(DB_PATH, db.serialize());
  } finally {
    db.close();
  }
  // Своя учётная запись проверки: db:ensure-admin создаёт её только в пустой таблице, а в
  // источнике администратор может уже быть. Чистится только копия
  withDb((copy) => copy.exec("DELETE FROM users"));
  for (const script of ["scripts/ensure-admin.ts", "scripts/seed.ts"]) {
    const run = spawnSync(path.join(BIN, "tsx"), [script], { env: env(), encoding: "utf-8" });
    if (run.status !== 0) throw new Error(`${script} упал:\n${run.stdout}${run.stderr}`);
  }
  console.log(`Копия: ${DB_PATH} (источник ${SOURCE} только читается)`);
  console.log("Сборка (next build на копии)…");
  const build = spawnSync(path.join(BIN, "next"), ["build"], { env: env({ NODE_ENV: "production" }), encoding: "utf-8" });
  if (build.status !== 0) throw new Error(`next build упал:\n${`${build.stdout}${build.stderr}`.slice(-2000)}`);
  const prerendered = /○ \/legal\/details/.test(build.stdout) && /○ \/_not-found/.test(build.stdout);
  check("сборка прошла; /legal/details и 404 собраны заранее (на них и проверяется сброс кеша)", prerendered, build.stdout.slice(-800));
}

// ── Сценарии ──────────────────────────────────────────────────────────────────

/** Тело формы редактора из текущих контактов */
function form(contacts: HotelContacts, updatedAt: string, patch: Record<string, unknown> = {}) {
  return {
    updatedAt,
    phone: contacts.phone,
    email: contacts.email,
    telegram: contacts.telegram ?? "",
    whatsapp: contacts.whatsapp ?? "",
    vkUrl: contacts.vkUrl ?? "",
    address: contacts.address,
    coordinates: contacts.coordinates,
    yandexPlaceUrl: contacts.yandexPlaceUrl ?? "",
    ...patch,
  };
}

/** Страницы, где видны контакты: заранее собранные и собираемые на запрос */
const STATIC_PAGES = ["/legal/details", "/no-such-page-contacts-check"];
const DYNAMIC_PAGES = ["/info/privacy", "/", "/booking", "/rooms/standard"];

const html = (text: string) => text.replace(/&/g, "&amp;");

async function pages(paths: string[]): Promise<Record<string, string>> {
  const result: Record<string, string> = {};
  for (const url of paths) result[url] = (await request("GET", url)).body;
  return result;
}

async function checkAccess(original: HotelContacts, updatedAt: string): Promise<void> {
  console.log("\n1. Доступ и страница редактора:");
  const before = fingerprint();
  const anonymous = await request("PUT", "/api/admin/hotel-contacts", form(original, updatedAt, { phone: "+7 900 111 22 33" }));
  check("без входа — 401, ничего не записано", anonymous.status === 401 && fingerprint() === before, String(anonymous.status));

  const login = await request("POST", "/api/admin/auth/login", ADMIN);
  check("вход в админку", login.status === 200 && cookie !== "", String(login.status));
  const page = await request("GET", "/admin/contacts");
  check(
    "страница редактора: текущие телефон, почта, улица; группы «Контакты», «Мессенджеры и соцсети», «Адрес отеля», «Яндекс Карты»",
    page.status === 200 &&
      [original.phone, original.email, original.address.street, "Мессенджеры и соцсети", "Адрес отеля", "Яндекс Карты"].every((t) =>
        page.body.includes(html(t))
      ),
    String(page.status)
  );
  const inputs = page.body.match(/<input\b[^>]*>/g) ?? [];
  const coords = original.coordinates;
  check(
    "полей для координат нет",
    coords !== null && !inputs.some((i) => i.includes(String(coords.lat)) || i.includes(String(coords.lng)) || /latitude|longitude/i.test(i))
  );
}

async function checkInvalid(original: HotelContacts, updatedAt: string): Promise<void> {
  console.log("\n2. Неверные значения и лишние поля:");
  const before = fingerprint();
  const bad = await request(
    "PUT",
    "/api/admin/hotel-contacts",
    form(original, updatedAt, {
      email: "info@",
      telegram: "https://t.me/+invite",
      vkUrl: "javascript:alert(1)",
      yandexPlaceUrl: "https://maps.example.com/x",
      address: { ...original.address, street: "  " },
      phone: "12",
      coordinates: { lat: 91, lng: 47.5 },
    })
  );
  const fields = Object.keys((bad.json.fields ?? {}) as object).sort();
  check(
    "неверные почта, Telegram, VK, ссылка на карточку, пустая улица, телефон, точка — 400 с ошибкой у каждого поля",
    bad.status === 400 &&
      isDeepStrictEqual(fields, ["coordinates", "email", "phone", "street", "telegram", "vkUrl", "yandexPlaceUrl"]),
    `${bad.status} ${JSON.stringify(bad.json)}`
  );
  check("одно неверное поле — не записано ни одно (сохранение целиком)", fingerprint() === before);

  for (const [name, body] of [
    ["координаты отдельными полями", { ...form(original, updatedAt), latitude: 1, longitude: 2 }],
    ["лишнее поле у точки", form(original, updatedAt, { coordinates: { lat: 1, lng: 2, zoom: 16 } })],
    ["незнакомое поле", { ...form(original, updatedAt), legalAddress: "x" }],
    ["незнакомая часть адреса", form(original, updatedAt, { address: { ...original.address, country: "RU" } })],
    ["без версии формы", { ...form(original, updatedAt), updatedAt: undefined }],
  ] as const) {
    const reply = await request("PUT", "/api/admin/hotel-contacts", body);
    check(`${name} — 400, ничего не записано`, reply.status === 400 && reply.json.error === "invalid_input" && fingerprint() === before, `${reply.status}`);
  }
}

async function checkSave(original: HotelContacts, updatedAt: string): Promise<void> {
  console.log("\n3. Сохранение:");
  const before = await pages([...STATIC_PAGES, ...DYNAMIC_PAGES]);
  check(
    "до сохранения все страницы показывают прежний телефон",
    Object.values(before).every((body) => body.includes(original.phone)),
    Object.entries(before).filter(([, b]) => !b.includes(original.phone)).map(([u]) => u).join(", ")
  );
  const rest = fingerprint(["hotel_contacts"]);
  const rowBefore = rawRow();

  const reply = await request(
    "PUT",
    "/api/admin/hotel-contacts",
    form(original, updatedAt, {
      phone: "8 900 111-22-33",
      email: "new-hotel@example.com",
      telegram: "https://t.me/new_hotel",
      whatsapp: "8 (900) 222-33-44",
      vkUrl: "vk.com/new_hotel",
      address: { postalCode: "", city: "Каспийск", street: "ул. Новая, 7", district: "Центр" },
      yandexPlaceUrl: "",
    })
  );
  check("сохранение — 200 и новая версия", reply.status === 200 && reply.json.updatedAt !== updatedAt, `${reply.status} ${JSON.stringify(reply.json)}`);

  const saved = admin();
  const expected: HotelContacts = {
    phone: "+7 900 111 22 33",
    email: "new-hotel@example.com",
    telegram: "new_hotel",
    whatsapp: "+79002223344",
    vkUrl: "https://vk.com/new_hotel",
    address: { postalCode: "", city: "Каспийск", street: "ул. Новая, 7", district: "Центр" },
    coordinates: original.coordinates,
    yandexPlaceUrl: null,
  };
  check("в базе — приведённые значения (телефон, имя Telegram, номер WhatsApp, ссылка VK)", isDeepStrictEqual(saved.contacts, expected), JSON.stringify(saved.contacts));
  const row = rawRow();
  check("пустые индекс и ссылка на карточку — NULL, а не пустая строка", row.address_postal_code === null && row.yandex_place_url === null);
  check("точка на карте не изменилась", row.latitude === rowBefore.latitude && row.longitude === rowBefore.longitude);
  check("остальная база не изменилась (в том числе метка переноса)", fingerprint(["hotel_contacts"]) === rest);
  const columns = withDb((db) => (db.prepare("PRAGMA table_info(hotel_contacts)").all() as { name: string }[]).map((c) => c.name));
  check(
    "в таблице нет масштаба карты, ключей и реквизитов — они не правятся отсюда",
    !columns.some((c) => /zoom|key|legal|inn|ogrn|smtp/i.test(c)) && siteConfig.location.mapZoom > 0
  );
  const seen = siteContacts();
  check("getHotelContacts() видит новые данные", isDeepStrictEqual(seen, expected), JSON.stringify(seen));
}

/** Контакты глазами кода сайта — в отдельном процессе на той же базе */
function siteContacts(): HotelContacts {
  const result = spawnSync(
    path.join(BIN, "tsx"),
    ["-e", `import("@/lib/hotelContacts").then((m) => process.stdout.write("\\n@@" + JSON.stringify(m.getHotelContacts())))`],
    { encoding: "utf-8", env: env() }
  );
  return JSON.parse(result.stdout.slice(result.stdout.lastIndexOf("@@") + 2)) as HotelContacts;
}

async function checkPublic(original: HotelContacts): Promise<void> {
  console.log("\n4. Сайт после сохранения, без новой сборки:");
  const after = await pages([...STATIC_PAGES, ...DYNAMIC_PAGES]);
  for (const url of [...STATIC_PAGES, ...DYNAMIC_PAGES]) {
    const body = after[url];
    const kind = STATIC_PAGES.includes(url) ? "собрана заранее" : "собирается на запрос";
    check(`${url} (${kind}): новый телефон, прежнего нет`, body.includes("+7 900 111 22 33") && !body.includes(original.phone));
  }
  const unknownStub = await request("GET", "/info/no-such-stub");
  check("неизвестная заглушка /info/… — по-прежнему 404", unknownStub.status === 404, String(unknownStub.status));
  const legal = after["/legal/details"];
  check(
    "реквизиты: новые почта и фактический адрес; юридический адрес прежний",
    legal.includes("new-hotel@example.com") && legal.includes("Каспийск, ул. Новая, 7") && legal.includes(html(siteConfig.legal!.legalAddress!))
  );
  const footer = after["/info/privacy"];
  const pointUrl = html(coordinatesMapUrl(original.coordinates!));
  check(
    "подвал: новые Telegram, WhatsApp, VK, район; без карточки адрес ведёт на точку",
    ["https://t.me/new_hotel", "https://wa.me/79002223344", "https://vk.com/new_hotel", "Центр", pointUrl].every((t) => footer.includes(t)) &&
      !footer.includes("yandex.ru/maps/-/")
  );
  const home = after["/"];
  check("главная: новый адрес в «Расположении», «Построить маршрут» — на точку", home.includes("ул. Новая, 7") && home.includes(pointUrl));

  // Ссылка гостя живёт до выезда плюс несколько дней — берём заявку с самым поздним выездом
  const token = withDb((db) => db.prepare("SELECT guest_token FROM bookings WHERE guest_token IS NOT NULL ORDER BY check_out DESC LIMIT 1").pluck().get() as string | undefined);
  if (!token) {
    check("страница заявки: есть заявка для проверки", false, "в копии нет заявок со ссылкой гостя");
    return;
  }
  const requestPage = (await request("GET", `/request/${token}`)).body;
  check(
    "страница заявки: новые телефон, Telegram, почта и адрес отеля",
    ["+7 900 111 22 33", "@new_hotel", "new-hotel@example.com", "ул. Новая, 7, Каспийск"].every((t) => requestPage.includes(t))
  );
}

async function checkStale(staleVersion: string): Promise<void> {
  console.log("\n5. Устаревшая форма:");
  const before = fingerprint();
  const current = admin();
  const reply = await request("PUT", "/api/admin/hotel-contacts", form(current.contacts, staleVersion, { phone: "+7 900 999 99 99" }));
  check("форма, открытая до чужого сохранения, — 409 stale, ничего не записано", reply.status === 409 && reply.json.error === "stale" && fingerprint() === before, `${reply.status}`);
}

async function checkChannels(original: HotelContacts): Promise<void> {
  console.log("\n6. Каналы и ссылка на карточку:");
  let current = admin();
  let reply = await request("PUT", "/api/admin/hotel-contacts", form(current.contacts, current.updatedAt, { telegram: "", whatsapp: "", vkUrl: "" }));
  const removed = rawRow();
  const page = (await request("GET", "/info/privacy")).body;
  check(
    "Telegram, WhatsApp, VK сняты — NULL, на сайте их нет",
    reply.status === 200 && removed.telegram === null && removed.whatsapp === null && removed.vk_url === null && !/t\.me\/|wa\.me\/|vk\.com\//.test(page)
  );

  current = admin();
  reply = await request(
    "PUT",
    "/api/admin/hotel-contacts",
    form(current.contacts, current.updatedAt, { telegram: "@panorama_hotel", yandexPlaceUrl: original.yandexPlaceUrl ?? "https://yandex.ru/maps/-/CXqhNZOJ" })
  );
  const back = (await request("GET", "/info/privacy")).body;
  const placeUrl = original.yandexPlaceUrl ?? "https://yandex.ru/maps/-/CXqhNZOJ";
  check(
    "Telegram добавлен, ссылка на карточку возвращена — кнопка карты в подвале ведёт на неё",
    reply.status === 200 && admin().contacts.telegram === "panorama_hotel" && back.includes("https://t.me/panorama_hotel") && back.includes(html(placeUrl)),
    `${reply.status}`
  );
  check("ссылка на карточку и каналы меняются — точка на карте прежняя", isDeepStrictEqual(admin().contacts.coordinates, original.coordinates));
}

async function checkPoint(original: HotelContacts): Promise<void> {
  console.log("\n8. Точка на карте:");
  const moved = { lat: 42.967289, lng: 47.503021 };
  let current = admin();
  const before = { address: current.contacts.address, placeUrl: current.contacts.yandexPlaceUrl };
  let reply = await request("PUT", "/api/admin/hotel-contacts", form(current.contacts, current.updatedAt, { coordinates: moved }));
  const saved = admin().contacts;
  check(
    "сохранение только точки: точка новая, адрес и ссылка на карточку прежние",
    reply.status === 200 &&
      isDeepStrictEqual(saved.coordinates, moved) &&
      isDeepStrictEqual(saved.address, before.address) &&
      saved.yandexPlaceUrl === before.placeUrl,
    `${reply.status} ${JSON.stringify(saved)}`
  );
  const home = (await request("GET", "/")).body;
  check("главная получает новую точку для карты", home.includes(String(moved.lat)) && home.includes(String(moved.lng)));

  current = admin();
  reply = await request("PUT", "/api/admin/hotel-contacts", form(current.contacts, current.updatedAt, { yandexPlaceUrl: "" }));
  const homeNoPlace = (await request("GET", "/")).body;
  check(
    "без карточки «Построить маршрут» ведёт на новую точку",
    reply.status === 200 && homeNoPlace.includes(html(coordinatesMapUrl(moved))) && !homeNoPlace.includes(html(coordinatesMapUrl(original.coordinates!)))
  );
  const page = await request("GET", "/admin/contacts");
  check("после перезагрузки редактор показывает сохранённую точку", page.body.includes(String(moved.lat)) && page.body.includes(String(moved.lng)));
}

function checkMail(): void {
  console.log("\n7. Письма после сохранения:");
  fs.rmSync(MAIL_DIR, { recursive: true, force: true });
  const code = `(async () => {
    const { buildGuestEmail } = await import("@/lib/notifications/guestEmail");
    const { sendMail } = await import("@/lib/notifications/email");
    const { db } = await import("@/lib/db");
    const { getBookingById } = await import("@/lib/db/bookings");
    const id = db.prepare("SELECT id FROM bookings WHERE guest_token IS NOT NULL ORDER BY id LIMIT 1").pluck().get();
    const mail = buildGuestEmail(getBookingById(id), "received", "http://127.0.0.1");
    const outcome = await sendMail({ to: "guest@example.com", subject: mail.subject, text: mail.text, html: mail.html });
    process.stdout.write("\\n@@" + JSON.stringify({ outcome }));
  })().catch((e) => { console.error(e); process.exit(1); })`;
  const run = spawnSync(path.join(BIN, "tsx"), ["-e", code], { encoding: "utf-8", env: env() });
  const files = fs.existsSync(MAIL_DIR) ? fs.readdirSync(MAIL_DIR).filter((f) => f.endsWith(".txt")) : [];
  const text = files.length ? fs.readFileSync(path.join(MAIL_DIR, files[0]), "utf-8") : "";
  check(
    "следующее письмо: «Ответ на» — новая почта, в подписи новые телефон и почта",
    run.status === 0 && text.includes("Ответ на: new-hotel@example.com") && text.includes("+7 900 111 22 33 · new-hotel@example.com"),
    `${run.stderr.slice(-400)}${text.slice(0, 200)}`
  );
}

async function main(): Promise<void> {
  prepare();
  const original = admin();
  await startServer();
  try {
    await checkAccess(original.contacts, original.updatedAt);
    await checkInvalid(original.contacts, original.updatedAt);
    await checkSave(original.contacts, original.updatedAt);
    await checkPublic(original.contacts);
    // Форма, открытая до сохранения выше, — устаревшая
    await checkStale(original.updatedAt);
    await checkChannels(original.contacts);
    checkMail();
    await checkPoint(original.contacts);
  } finally {
    stopServer();
  }
  fs.writeFileSync(path.join(WORK_DIR, "server.log"), serverLog);
  const errors = serverLog.split("\n").filter((line) => /⨯|Error:/.test(line));
  check("в журнале сервера нет ошибок", errors.length === 0, `${errors.slice(0, 3).join(" | ")} (журнал: ${WORK_DIR}/server.log)`);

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
    stopServer();
    if (process.exitCode !== 1) fs.rmSync(WORK_DIR, { recursive: true, force: true });
  });
