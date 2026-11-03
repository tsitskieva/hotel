import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { servicePublicMigration } from "@/config/service-public-migration";
import { siteConfig } from "@/config/site.config";
import { hotelToday, shiftDays } from "@/lib/dates";

/**
 * Первый запуск нового отеля на пустой базе (задача 19): у каждого клиента база стартует пустой.
 *
 *   npm run check:first-run            # сайт — next dev
 *   npm run check:first-run -- --prod  # next build на пустой базе, затем next start
 *
 * Проверяет:
 * 1. `db:ensure-admin` на папке без базы создаёт файл, схему, услуги и одну учётную запись;
 *    повторный запуск — даже с другим ADMIN_PASSWORD — ничего не меняет;
 * 2. восемь `db:ensure-admin` одновременно на новой базе — все без ошибок, запись одна;
 * 3. (--prod) `next build` на пустой базе проходит: воркеры сборки открывают её одновременно;
 * 4. сайт на папке без базы: первым запросом — вход в админку, следом запросы разом (вход,
 *    главная, заявка): ни одного 500; затем вход → заявка с сайта → подтверждение
 *    администратором, без перезапуска.
 * До задачи 19 падали 3 и 4: цикл импортов lib/db.ts ⇄ lib/db/users.ts (lib/db/firstRun.ts)
 * и гонка «проверил, что пусто, — вставил» между процессами.
 *
 * РАБОЧАЯ БАЗА НЕ ОТКРЫВАЕТСЯ. Все базы — новые, во временной папке ОС; DATABASE_PATH из .env
 * перекрыт. Писем нет: MAIL_PREVIEW_DIR во временной папке, SMTP заведомо нерабочий (.invalid).
 * Сервер собирается в свою папку `tmp/first-run-check/next` (её пути уже есть в tsconfig.json)
 * и работает рядом с обычным `npm run dev` и `check:race`.
 */

const PROD = process.argv.includes("--prod");
const WORK_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "panorama-first-run-"));
const DIST_DIR = path.join("tmp", "first-run-check", "next");
const BIN = path.join(process.cwd(), "node_modules", ".bin");
const ADMIN = { email: "first-run@example.com", password: randomBytes(12).toString("hex") };

const failures: string[] = [];
let server: ChildProcess | null = null;
let serverLog = "";
let port = 0;
let cookie = "";

function check(name: string, ok: boolean, detail = ""): void {
  console.log(`  ${ok ? "✓" : "✗"} ${name}${ok || !detail ? "" : ` — ${detail}`}`);
  if (!ok) failures.push(detail ? `${name}: ${detail}` : name);
}

/** Путь к базе новой «папки отеля»; самого файла ещё нет */
function freshDb(name: string): string {
  return path.join(WORK_DIR, name, "data", "hotel.db");
}

function env(dbPath: string, extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  return {
    ...process.env,
    DATABASE_PATH: dbPath,
    ADMIN_EMAIL: ADMIN.email,
    ADMIN_PASSWORD: ADMIN.password,
    SESSION_SECRET: randomBytes(32).toString("base64"),
    ADMIN_EMAIL_TO: "first-run@example.com",
    MAIL_PREVIEW_DIR: path.join(WORK_DIR, "mail"),
    SMTP_HOST: "smtp.first-run.invalid",
    SMTP_USER: "first-run",
    SMTP_PASS: "first-run",
    BOOKING_MODE: "pending",
    PANORAMA_CHECK_DIST_DIR: DIST_DIR,
    ...extra,
  };
}

function readDb<T>(dbPath: string, read: (db: Database.Database) => T): T {
  const db = new Database(dbPath, { readonly: true, fileMustExist: true });
  try {
    return read(db);
  } finally {
    db.close();
  }
}

/**
 * Категории номеров после первого запуска: из конфига, по порядку, и база переключена (этап 5);
 * удобства категорий — из конфига в каталоге, переход отмечен (этап 7); «Главное в номере» — из
 * конфига в колонках категорий, фото — строкой media, переход отмечен (этап 8); «Ключевые
 * услуги» — карточки конфига, витрина услуг с подписью фото на связи, переход отмечен (этап 9)
 */
function checkRoomCategories(dbPath: string): void {
  const state = readDb(dbPath, (db) => ({
    rows: db.prepare("SELECT id, status, is_active, units_count, sort_order FROM room_categories ORDER BY sort_order, id").all() as {
      id: string;
      status: string;
      is_active: number;
      units_count: number;
      sort_order: number;
    }[],
    handoff: (db.prepare("SELECT key FROM legacy_handoff ORDER BY key").all() as { key: string }[]).map((r) => r.key),
    amenities: (db.prepare("SELECT COUNT(*) AS n FROM amenities").get() as { n: number }).n,
    links: (db.prepare("SELECT COUNT(*) AS n FROM room_category_amenities").get() as { n: number }).n,
    features: db
      .prepare(
        `SELECT rc.id, rc.feature_enabled AS enabled, rc.feature_heading AS heading, m.path AS image
         FROM room_categories rc LEFT JOIN media m ON m.id = rc.feature_media_id ORDER BY rc.sort_order, rc.id`
      )
      .all() as { id: string; enabled: number; heading: string | null; image: string | null }[],
    featured: (
      db
        .prepare(
          `SELECT COALESCE('service:' || p.service_id, 'amenity') AS ref FROM showcase_placements p
           WHERE p.block = 'services_featured' ORDER BY p.sort_order`
        )
        .all() as { ref: string }[]
    ).map((r) => r.ref),
    serviceLinks: (
      db
        // Связи услуг из возможностей отеля (шаг C2) сверяет npm run check:service-model
        .prepare(
          "SELECT l.service_id || ':' || m.path || ':' || COALESCE(l.alt, '') AS link FROM service_media l JOIN media m ON m.id = l.media_id WHERE l.service_id NOT LIKE 'svc_amenity_%' ORDER BY l.service_id"
        )
        .all() as { link: string }[]
    ).map((r) => r.link),
  }));
  const expected = siteConfig.rooms.map((r) => `${r.id}:${r.unitsCount}`).join(" ");
  const actual = state.rows.map((r) => `${r.id}:${r.units_count}`).join(" ");
  check(`категории номеров из конфига по порядку (${siteConfig.rooms.length})`, actual === expected, `в базе ${actual}`);
  check(
    "категории опубликованы и в продаже",
    state.rows.every((r) => r.status === "published" && r.is_active === 1),
    JSON.stringify(state.rows)
  );
  check(
    "база переключена (снимок, исходные значения, метки переходов удобств, «Главного в номере», фото категорий, витрины, единой модели услуг, характеристик карточки, прежнего тизера SPA, контактов отеля, «Сервиса и заботы», блока «Городские места рядом» и реквизитов организации)",
    state.handoff.join(",") ===
      "home_care,home_leisure,hotel_contacts,legal_details,leisure_catalog,leisure_illustrations,room_amenities,room_baseline,room_card_layout,room_card_specs,room_feature,room_overrides,room_photos,service_expanded_legacy,service_public_model,service_showcase,site_documents,social_links",
    state.handoff.join(",")
  );
  const names = new Set(siteConfig.rooms.flatMap((r) => r.amenityCategories.flatMap((g) => g.items)));
  const links = siteConfig.rooms.reduce((n, r) => n + r.amenityCategories.reduce((m, g) => m + g.items.length, 0), 0);
  check(
    `удобства категорий из конфига в каталоге (${names.size}, связей ${links})`,
    state.amenities === names.size && state.links === links,
    `в базе ${state.amenities}, связей ${state.links}`
  );
  const wantFeatures = siteConfig.rooms.map((r) => ({
    id: r.id,
    enabled: r.feature ? 1 : 0,
    heading: r.feature?.heading ?? null,
    image: r.feature?.image || null,
  }));
  check(
    `«Главное в номере» из конфига в категориях, с фото (${siteConfig.rooms.filter((r) => r.feature).length})`,
    JSON.stringify(state.features) === JSON.stringify(wantFeatures),
    JSON.stringify(state.features)
  );
  const cards = siteConfig.servicesPage?.featured?.items ?? [];
  const wantFeatured = cards.map((c) => (c.serviceId ? `service:${c.serviceId}` : "amenity"));
  const wantLinks = cards
    .flatMap((c) => (c.serviceId && c.image ? [`${c.serviceId}:${c.image.src}:${c.image.alt}`] : []))
    .sort();
  check(
    `«Ключевые услуги» из конфига по порядку, фото карточек услуг с подписью (${cards.length})`,
    JSON.stringify(state.featured) === JSON.stringify(wantFeatured) && JSON.stringify(state.serviceLinks) === JSON.stringify(wantLinks),
    `${JSON.stringify(state.featured)} ${JSON.stringify(state.serviceLinks)}`
  );
}

const usersOf = (dbPath: string) =>
  readDb(dbPath, (db) => db.prepare("SELECT email, password_hash AS hash FROM users").all()) as {
    email: string;
    hash: string;
  }[];

// ── db:ensure-admin ───────────────────────────────────────────────────────────

/** Та же команда, что `npm run db:ensure-admin`, но с окружением проверки вместо .env */
function ensureAdmin(dbPath: string, extra: Record<string, string> = {}): Promise<{ code: number; out: string }> {
  return new Promise((resolve) => {
    const child = spawn(path.join(BIN, "tsx"), ["scripts/ensure-admin.ts"], { env: env(dbPath, extra) });
    let out = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (out += d));
    child.on("close", (code) => resolve({ code: code ?? 1, out: out.trim() }));
  });
}

async function checkEnsureAdmin(): Promise<void> {
  console.log("\ndb:ensure-admin на папке без базы:");
  const dbPath = freshDb("ensure-admin");
  const first = await ensureAdmin(dbPath);
  check("первый запуск без ошибок", first.code === 0, first.out);
  check("файл базы создан", fs.existsSync(dbPath));
  if (!fs.existsSync(dbPath)) return;
  const users = usersOf(dbPath);
  check("одна учётная запись из ADMIN_EMAIL", users.length === 1 && users[0].email === ADMIN.email, JSON.stringify(users.map((u) => u.email)));
  const services = readDb(dbPath, (db) => (db.prepare("SELECT COUNT(*) AS n FROM services").get() as { n: number }).n);
  // Плюс услуги, которыми перенос в единую модель (шаг C2) делает возможности отеля
  const migrated = servicePublicMigration.amenityServices.length;
  check(
    `услуги из конфига (${siteConfig.services.length}) и из возможностей отеля (${migrated})`,
    services === siteConfig.services.length + migrated,
    `в базе ${services}`
  );
  checkRoomCategories(dbPath);

  const again = await ensureAdmin(dbPath, { ADMIN_PASSWORD: "другой-пароль-после-первого-запуска" });
  const after = usersOf(dbPath);
  check("повторный запуск без ошибок", again.code === 0, again.out);
  check(
    "повторный запуск с другим паролем запись не меняет",
    after.length === 1 && after[0].hash === users[0]?.hash,
    `${after.length} записей`
  );

  console.log("\nВосемь db:ensure-admin одновременно на новой базе:");
  const parallelDb = freshDb("ensure-admin-parallel");
  const runs = await Promise.all(Array.from({ length: 8 }, () => ensureAdmin(parallelDb)));
  const failed = runs.filter((r) => r.code !== 0);
  check("все без ошибок", failed.length === 0, failed[0]?.out.split("\n").find((l) => /Error/.test(l)) ?? "");
  check("учётная запись одна", fs.existsSync(parallelDb) && usersOf(parallelDb).length === 1);
  if (fs.existsSync(parallelDb)) checkRoomCategories(parallelDb);
}

// ── Сервер ────────────────────────────────────────────────────────────────────

interface Reply {
  status: number;
  json: Record<string, unknown>;
}

function request(method: string, url: string, body?: unknown): Promise<Reply> {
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
            json = { raw: data.slice(0, 120) };
          }
          resolve({ status: res.statusCode ?? 0, json });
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

function checkBuild(): void {
  console.log("\nnext build на пустой базе:");
  const dbPath = freshDb("build");
  const build = spawnSync(path.join(BIN, "next"), ["build"], {
    env: env(dbPath, { NODE_ENV: "production" }),
    encoding: "utf-8",
  });
  const out = `${build.stdout}${build.stderr}`;
  check("сборка прошла", build.status === 0, out.split("\n").filter((l) => /Error|error/.test(l)).slice(0, 3).join(" | "));
  if (build.status !== 0) throw new Error("Без сборки сайт проверить нельзя.");
  check("учётная запись одна", fs.existsSync(dbPath) && usersOf(dbPath).length === 1);
  if (fs.existsSync(dbPath)) checkRoomCategories(dbPath);
}

async function startServer(dbPath: string): Promise<void> {
  port = await freePort();
  const args = [PROD ? "start" : "dev", "-p", String(port), "-H", "127.0.0.1"];
  server = spawn(path.join(BIN, "next"), args, {
    env: env(dbPath, { PUBLIC_SITE_URL: `http://127.0.0.1:${port}`, ...(PROD ? { NODE_ENV: "production" } : {}) }),
    detached: true,
  });
  server.stdout?.on("data", (d) => (serverLog += d));
  server.stderr?.on("data", (d) => (serverLog += d));

  // robots.txt базу не открывает: первыми к базе должны прийти запросы проверки
  const deadline = Date.now() + 90_000;
  while (Date.now() < deadline && server.exitCode === null) {
    if (/Ready in/.test(serverLog)) {
      const alive = await request("GET", "/robots.txt").then((r) => r.status === 200, () => false);
      if (alive && server.exitCode === null) return;
    }
    await sleep(500);
  }
  const hint = /already running/i.test(serverLog) ? `\nВ папке ${DIST_DIR} уже работает сервер проверки.` : "";
  throw new Error(`Сервер проверки не поднялся.${hint}\n--- журнал сервера ---\n${serverLog.slice(-2000)}`);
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

async function checkSite(): Promise<void> {
  console.log(`\nСайт (${PROD ? "next start" : "next dev"}) на папке без базы, без db:ensure-admin:`);
  const dbPath = freshDb("site");
  await startServer(dbPath);

  const login = () => request("POST", "/api/admin/auth/login", ADMIN);
  // Первым — один вход: до задачи 19 именно маршрут входа, загрузив базу раньше других, ронял
  // все API. Разом запросы компилируются в dev в случайном порядке, и дефект мог не проявиться.
  const firstLogin = await login();
  check("первый запрос — вход в админку", firstLogin.status === 200, String(firstLogin.status));
  const burst = await Promise.all([
    login(),
    request("GET", "/"),
    request("POST", "/api/bookings", {}),
    request("GET", "/api/admin/live"),
    login(),
  ]);
  check("следом запросы разом — ни одного 500", burst.every((r) => r.status < 500), burst.map((r) => r.status).join(" "));
  check("учётная запись одна", usersOf(dbPath).length === 1);

  cookie = "";
  const signedIn = await login();
  check("вход в админку", signedIn.status === 200 && cookie !== "", String(signedIn.status));

  // Категория, которую сайт показывает первой, — из базы, как её видит сервер
  const room = readDb(dbPath, (db) =>
    db.prepare("SELECT id FROM room_categories WHERE status = 'published' AND is_active = 1 ORDER BY sort_order, id LIMIT 1").get()
  ) as { id: string };
  const checkIn = shiftDays(hotelToday(), 30);
  // Без записи о согласии заявка не принимается и ничего не пишет
  const oldTab = await request("POST", "/api/bookings", { roomId: room.id, checkIn, checkOut: shiftDays(checkIn, 2), guests: 1, upsellIds: [], guestName: "Вкладка до выкладки", contact: "+7 900 000 19 19" });
  check("заявка без записи о согласии: отказ", oldTab.status === 409 && oldTab.json.error === "documents_not_accepted", `${oldTab.status} ${JSON.stringify(oldTab.json).slice(0, 200)}`);
  check("отказ ничего не записал", readDb(dbPath, (db) => db.prepare("SELECT COUNT(*) FROM bookings").pluck().get()) === 0);

  // Какие редакции действуют, сервер называет сам, как устаревшей вкладке
  const consentCheckIn = shiftDays(hotelToday(), 40);
  const consentStay = { roomId: room.id, checkIn: consentCheckIn, checkOut: shiftDays(consentCheckIn, 2), guests: 1, upsellIds: [], guestName: "Проверка согласия", contact: "+7 900 000 19 19" };
  const staleTab = await request("POST", "/api/bookings", { ...consentStay, acceptedEditions: { booking_terms: 999999, consent: 999999 } });
  const shown = staleTab.json.documents as { booking_terms: { editionId: number }; consent: { editionId: number } } | undefined;
  check("устаревшая вкладка: отказ с действующими редакциями", staleTab.status === 409 && staleTab.json.error === "documents_changed" && typeof shown?.consent.editionId === "number", `${staleTab.status} ${JSON.stringify(staleTab.json).slice(0, 200)}`);
  if (!shown) return;
  const acceptedEditions = { booking_terms: shown.booking_terms.editionId, consent: shown.consent.editionId };

  const booking = await request("POST", "/api/bookings", {
    roomId: room.id,
    checkIn,
    checkOut: shiftDays(checkIn, 2),
    guests: 1,
    upsellIds: [],
    guestName: "Проверка первого запуска",
    contact: "+7 900 000 19 19",
    acceptedEditions,
  });
  const id = booking.json.id as number | undefined;
  check("заявка с сайта принята", booking.status === 200 && typeof id === "number", `${booking.status} ${JSON.stringify(booking.json)}`);
  if (typeof id !== "number") return;

  const confirm = await request("PATCH", `/api/admin/bookings/${id}`, { type: "status", status: "confirmed" });
  check("подтверждение администратором", confirm.status === 200, `${confirm.status} ${JSON.stringify(confirm.json)}`);
  const status = readDb(dbPath, (db) => (db.prepare("SELECT status FROM bookings WHERE id = ?").get(id) as { status: string }).status);
  check("в базе — бронь", status === "confirmed", status);

  // Согласие на настоящем сервере: значения полей и шрифт читает ручка заявки, а PDF собирает pdfkit. С `--prod` это единственный прогон на next start
  const accepted = await request("POST", "/api/bookings", { ...consentStay, acceptedEditions });
  const acceptedId = accepted.json.id as number | undefined;
  check("повтор с действующими редакциями принят", accepted.status === 200 && typeof acceptedId === "number", `${accepted.status} ${JSON.stringify(accepted.json).slice(0, 200)}`);
  if (typeof acceptedId !== "number") return;
  const record = JSON.parse(readDb(dbPath, (db) => db.prepare("SELECT document_acceptance FROM bookings WHERE id = ?").pluck().get(acceptedId)) as string) as { role: string; editionId: number; fieldValues: Record<string, string> }[];
  const consentEntry = record.find((entry) => entry.role === "consent");
  check("записаны обе редакции со значениями полей", record.length === 2 && Object.keys(consentEntry?.fieldValues ?? {}).length > 0, JSON.stringify(record).slice(0, 200));
  const consentDocument = readDb(dbPath, (db) => db.prepare("SELECT id FROM site_documents WHERE role = 'consent'").pluck().get()) as string;
  const acceptedPage = await request("GET", `/documents/preview/${consentDocument}?acceptance=${acceptedId}`);
  check("редакция гостя открывается под сессией", acceptedPage.status === 200, String(acceptedPage.status));
  const acceptedPdf = await request("GET", `/api/admin/legal-documents/${consentDocument}/pdf?acceptance=${acceptedId}`);
  check("PDF редакции гостя собирается", acceptedPdf.status === 200, String(acceptedPdf.status));

  const crashed = serverLog.split("\n").filter((l) => /⨯|TypeError|SqliteError/.test(l));
  check("в журнале сервера нет ошибок", crashed.length === 0, crashed.slice(0, 2).join(" | "));
}

async function main(): Promise<void> {
  await checkEnsureAdmin();
  if (PROD) checkBuild();
  await checkSite();

  if (failures.length > 0) {
    console.log(`\nПРОВАЛ — ${failures.length}:`);
    for (const f of failures) console.log(`  • ${f}`);
    console.log(`\nБазы оставлены для разбора: ${WORK_DIR}`);
    process.exitCode = 1;
  } else {
    console.log("\nПервый запуск работает.");
  }
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    console.log(`Базы оставлены для разбора: ${WORK_DIR}`);
    process.exitCode = 1;
  })
  .finally(() => {
    stopServer();
    if (process.exitCode !== 1) fs.rmSync(WORK_DIR, { recursive: true, force: true });
  });
