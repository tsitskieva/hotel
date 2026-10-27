import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import sharp from "sharp";

/**
 * «Сервис и забота» на главной — экран «Услуги → На главной» (lib/db/homeCare.ts, lib/homeCare.ts,
 * lib/db/homeCareHandoff.ts):
 *
 *   npm run check:home-care            # сервер next dev
 *   npm run check:home-care -- --prod  # next build + next start
 *   npm run check:home-care -- --skip-http
 *
 * 1. переход из конфига: блок, четыре места в порядке конфига, свой текст дословно, фото; публичные
 *    заголовки по действующему представлению; повтор ничего не пишет; метка — конфиг больше не читается и
 *    изменённое владельцем не возвращается; база «как на сервере» даёт то же; существующие строки без метки
 *    не перезаписываются без доказанного происхождения (совпали — дописывается свой текст, нет — отказ без
 *    записи); отказы по конфигу; восемь открытий разом;
 * 2. сайт: 0/1/2/3/4 доступных, недоступность и восстановление на прежних местах, ключевая «0 или 2–4»,
 *    скрытая категория, расширенная, fallback текста (свой → публичный ≤120 → нет, внутреннее описание не
 *    публикуется), показ без заголовка / фото / при выключенном;
 * 3. запись: версия (две вкладки, гонка двух процессов), лимит 4, повтор, несуществующая и недоступная
 *    новая услуга (уже стоящая недоступная остаётся), длины, фото, атомарность отказа, порядок 0..N−1;
 * 4. независимость: услуги, публичные читатели и заявка не меняются от записи блока и наоборот;
 * 5. удаление услуги: отказ, пока она выбрана (даже при выключенном блоке);
 * 6. media C7: реестр и триггеры, подпись на месте показа, корзина, уборка, резервная копия;
 * 7. HTTP: меню, страница, ручка (401, 409, 400, 200), главная и /services.
 *
 * РАБОЧАЯ БАЗА И data/media НЕ ОТКРЫВАЮТСЯ: база и папка фото — во временной папке ОС, пути заданы до
 * импорта модулей базы (scripts/requireScratchDb.ts); рабочие файлы только сверяются по размеру и
 * времени. Падение — код 1.
 *
 * Обязательна при правке lib/homeCare*.ts, lib/db/homeCare*.ts, components/landing/Care.tsx,
 * components/admin/services/HomeCare*.tsx, /api/admin/services/home-care, showcase_placements (home_care),
 * home_care_block и удаления услуг.
 */

const CHILD_OPEN = process.argv.find((arg) => arg.startsWith("--child-open"));
const CHILD_SAVE = process.argv.find((arg) => arg.startsWith("--child-save="));
const PROD = process.argv.includes("--prod");
const SKIP_HTTP = process.argv.includes("--skip-http");
const failures: string[] = [];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const TSX = path.join(process.cwd(), "node_modules", ".bin", "tsx");

function check(name: string, ok: boolean, detail = ""): void {
  console.log(`  ${ok ? "✓" : "✗"} ${name}${ok || !detail ? "" : ` — ${detail}`}`);
  if (!ok) failures.push(detail ? `${name}: ${detail}` : name);
}

// ── HTTP ─────────────────────────────────────────────────────────────────────────────────────

interface Reply {
  status: number;
  body: string;
  json: Record<string, unknown>;
  location: string | null;
}

let cookie = "";
function request(port: number, method: string, urlPath: string, body?: unknown): Promise<Reply> {
  const payload = body === undefined ? "" : JSON.stringify(body);
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        host: "127.0.0.1",
        port,
        method,
        path: urlPath,
        agent: false,
        headers: {
          ...(payload ? { "content-type": "application/json", "content-length": Buffer.byteLength(payload) } : {}),
          ...(cookie ? { cookie } : {}),
          origin: `http://127.0.0.1:${port}`,
        },
      },
      (res) => {
        const parts: Buffer[] = [];
        res.on("data", (d) => parts.push(d));
        res.on("end", () => {
          const setCookie = res.headers["set-cookie"];
          if (setCookie) cookie = setCookie.map((c) => c.split(";")[0]).join("; ");
          const text = Buffer.concat(parts).toString("utf8");
          let json: Record<string, unknown> = {};
          try {
            json = JSON.parse(text);
          } catch {
            // не JSON — страница
          }
          resolve({ status: res.statusCode ?? 0, body: text, json, location: (res.headers.location as string | undefined) ?? null });
        });
        res.on("error", reject);
      }
    );
    req.on("error", reject);
    if (payload) req.write(payload);
    req.end();
  });
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address() as net.AddressInfo;
      probe.close(() => resolve(port));
    });
    probe.on("error", reject);
  });
}

const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
const activeLinks = (html: string): string[] => [...html.matchAll(/<a [^>]*aria-current="page"[^>]*>([\s\S]*?)<\/a>/g)].map((m) => text(m[1]!));

// ── дочерние процессы ────────────────────────────────────────────────────────────────────────

/** Открывает базу из DATABASE_PATH кодом сайта (переход при открытии) */
async function childOpen(): Promise<void> {
  await import("./requireScratchDb");
  await import("@/lib/db");
  process.stdout.write(JSON.stringify({ ok: true }));
  process.exit(0);
}

/** Гонка двух вкладок: оба читают версию, ждут общий старт и пишут разные заголовки */
async function childSave(spec: string): Promise<void> {
  const [heading, startAt] = spec.slice("--child-save=".length).split("@");
  await import("./requireScratchDb");
  const hc = await import("@/lib/db/homeCare");
  const row = hc.readHomeCareRow()!;
  const items = hc.listHomeCarePlacements().map((p) => ({ serviceId: p.serviceId, teaser: p.teaser }));
  while (Date.now() < Number(startAt)) {
    // ждём общий старт, чтобы записи шли разом
  }
  const result = hc.saveHomeCare(
    { enabled: row.enabled, eyebrow: row.eyebrow, heading: decodeURIComponent(heading!), intro: row.intro, photo: row.mediaId ? { mediaId: row.mediaId, alt: row.mediaAlt } : null, items },
    row.version
  );
  process.stdout.write(JSON.stringify(result.ok ? { ok: true } : { ok: false, error: result.error }));
  process.exit(0);
}

function runChild(args: string[], env: NodeJS.ProcessEnv): Promise<{ code: number | null; out: string; err: string }> {
  return new Promise((resolve) => {
    const proc = spawn(TSX, [path.join("scripts", "home-care-check.ts"), ...args], { env, stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    let err = "";
    proc.stdout.on("data", (d) => (out += d));
    proc.stderr.on("data", (d) => (err += d));
    proc.on("close", (code) => resolve({ code, out, err }));
  });
}

// ── основная проверка ────────────────────────────────────────────────────────────────────────

async function main(): Promise<void> {
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "panorama-home-care-"));
  const DB_FILE = path.join(workDir, "data", "hotel.db");
  const MEDIA = path.join(workDir, "data", "media");
  fs.mkdirSync(path.dirname(DB_FILE), { recursive: true });
  process.env.DATABASE_PATH = DB_FILE;
  process.env.MEDIA_DIR = MEDIA;
  await import("./requireScratchDb");
  console.log(`Папка проверки: ${workDir}`);

  const watched = ["data/hotel.db", "data/working-2026-10-15/hotel.db"].map((p) => path.resolve(p));
  const stamp = (p: string) => (fs.existsSync(p) ? `${fs.statSync(p).mtimeMs}:${fs.statSync(p).size}` : "нет");
  const watchedMedia = ["data/media", "data/working-2026-10-15/media"].map((p) => path.resolve(p));
  const listing = (p: string) => (fs.existsSync(p) ? fs.readdirSync(p).join(",") : "нет");
  const before = { dbs: watched.map(stamp), media: watchedMedia.map(listing) };
  const tsconfigBefore = fs.readFileSync("tsconfig.json", "utf8");

  const ADMIN = { email: "home-care@example.com", password: randomBytes(12).toString("hex") };
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    DATABASE_PATH: DB_FILE,
    MEDIA_DIR: MEDIA,
    SESSION_SECRET: randomBytes(32).toString("base64"),
    ADMIN_EMAIL: ADMIN.email,
    ADMIN_PASSWORD: ADMIN.password,
    ADMIN_EMAIL_TO: ADMIN.email,
    MAIL_PREVIEW_DIR: path.join(workDir, "mail"),
    SMTP_HOST: "smtp.home-care.invalid",
    SMTP_USER: "home-care",
    SMTP_PASS: "home-care",
    BOOKING_MODE: "pending",
  };
  const init = spawnSync(TSX, ["scripts/ensure-admin.ts"], { encoding: "utf-8", env });
  if (init.status !== 0) throw new Error(`инициализация базы: код ${init.status}\n${init.stderr}`);

  let server: ChildProcess | undefined;
  try {
    const { db } = await import("@/lib/db");
    const hc = await import("@/lib/db/homeCare");
    const { handoffHomeCare, deriveHomeCareItems, homeCareSwitched, HomeCareHandoffRefusal } = await import("@/lib/db/homeCareHandoff");
    const { getHomeCare } = await import("@/lib/homeCare");
    const { getHomeCareAdminState } = await import("@/lib/homeCareAdmin");
    const { HOME_CARE_LIMITS, homeCareWarning } = await import("@/lib/homeCareFields");
    const svc = await import("@/lib/db/services");
    const { updateServiceCategory } = await import("@/lib/db/serviceCategories");
    const { getKeyServiceCards, getOrdinaryServiceCatalog } = await import("@/lib/showcase");
    const { getExpandedPromos } = await import("@/lib/expandedServices");
    const { MEDIA_REFERENCES, mediaReferenceKeys, unreferencedMediaSql } = await import("@/lib/db/mediaReferences");
    const { ingestUpload, createGates } = await import("@/lib/media/upload");
    const { runMediaCleanup } = await import("@/lib/media/cleanup");
    const { createBackup } = await import("@/lib/media/backup");
    const { siteConfig } = await import("@/config/site.config");
    const { servicePublicMigration } = await import("@/config/service-public-migration");
    const { fillExpandedContent } = await import("./expandedFixture");

    fs.mkdirSync(MEDIA, { recursive: true });
    const upload = async (): Promise<{ id: number; path: string }> => {
      const data = await sharp(randomBytes(120 * 90 * 3), { raw: { width: 120, height: 90, channels: 3 } }).jpeg({ quality: 80 }).toBuffer();
      const result = await ingestUpload(
        { body: new Blob([new Uint8Array(data)]).stream(), contentLength: String(data.length), signal: new AbortController().signal, db, mediaDir: MEDIA },
        { gates: createGates(4, 1) }
      );
      if (!result.ok) throw new Error(`загрузка не прошла: ${result.error}`);
      return result.media;
    };

    const CONFIG_IDS = ["breakfast", "svc_amenity_support", "svc_amenity_parking", "svc_amenity_wifi"];
    const q = <T,>(sql: string, ...args: unknown[]) => db.prepare(sql).all(...args) as T[];
    const one = <T,>(sql: string, ...args: unknown[]) => db.prepare(sql).get(...args) as T | undefined;
    const setVisible = (id: string, visible: boolean) => db.prepare("UPDATE services SET public_visible = ? WHERE id = ?").run(visible ? 1 : 0, id);
    const fpOf = (conn: { prepare: Database.Database["prepare"] }) =>
      JSON.stringify([
        conn.prepare("SELECT id, enabled, eyebrow, heading, intro, media_id, media_alt FROM home_care_block").all(),
        conn.prepare("SELECT service_id, hotel_amenity_id, group_key, sort_order, teaser FROM showcase_placements WHERE block = 'home_care' ORDER BY sort_order, id").all(),
      ]);
    const markerOf = (conn: { prepare: Database.Database["prepare"] }) => conn.prepare("SELECT 1 FROM legacy_handoff WHERE key = 'home_care'").get() !== undefined;
    const snapshotServices = () => JSON.stringify(q("SELECT * FROM services ORDER BY id"));
    const publicSnapshot = () => JSON.stringify([getKeyServiceCards(), getOrdinaryServiceCatalog(), getExpandedPromos(), svc.listActiveServices()]);
    const version = () => hc.readHomeCareRow()?.version ?? "";
    const save = (input: Partial<Parameters<typeof hc.saveHomeCare>[0]> = {}) => {
      const row = hc.readHomeCareRow();
      const placements = hc.listHomeCarePlacements();
      return hc.saveHomeCare(
        {
          enabled: row?.enabled ?? true,
          eyebrow: row?.eyebrow ?? null,
          heading: row?.heading ?? null,
          intro: row?.intro ?? null,
          photo: row?.mediaId ? { mediaId: row.mediaId, alt: row.mediaAlt } : null,
          items: placements.map((p) => ({ serviceId: p.serviceId, teaser: p.teaser })),
          ...input,
        },
        version()
      );
    };
    const must = (result: ReturnType<typeof save>) => {
      if (!result.ok) throw new Error(`фикстура: ${JSON.stringify(result)}`);
    };
    const itemsOf = () => getHomeCare()?.items.map((item) => item.id) ?? null;
    const copyDb = (name: string): string => {
      const target = path.join(workDir, `${name}.db`);
      const source = new Database(DB_FILE);
      source.pragma("wal_checkpoint(TRUNCATE)");
      source.close();
      fs.copyFileSync(DB_FILE, target);
      return target;
    };
    const withRaw = <T,>(file: string, fn: (conn: Database.Database) => T): T => {
      const conn = new Database(file);
      try {
        return fn(conn);
      } finally {
        conn.close();
      }
    };
    const unswitch = (file: string) =>
      withRaw(file, (conn) => {
        conn.prepare("DELETE FROM legacy_handoff WHERE key = 'home_care'").run();
        conn.prepare("DELETE FROM home_care_block").run();
        conn.prepare("DELETE FROM showcase_placements WHERE block = 'home_care'").run();
      });
    const caught = (fn: () => void): unknown => {
      try {
        fn();
        return null;
      } catch (error) {
        return error;
      }
    };

    // ── 1. переход из конфига ──
    console.log("\n1. Переход из конфига:");
    const photoPath = siteConfig.care.image;
    const configItems = deriveHomeCareItems();
    check("пункты конфига → четыре услуги в порядке конфига", JSON.stringify(configItems.map((i) => i.serviceId)) === JSON.stringify(CONFIG_IDS), JSON.stringify(configItems));
    check("метка поставлена при открытии базы", homeCareSwitched(db));
    const block0 = one<{ enabled: number; eyebrow: string; heading: string; intro: string; media_id: number; media_alt: string | null }>("SELECT * FROM home_care_block WHERE id = 1")!;
    const photoRow = one<{ id: number; source: string; alt: string | null }>("SELECT id, source, alt FROM media WHERE path = ?", photoPath);
    check(
      "строка блока — как в конфиге: показ включён, тексты, фото static_demo без своей подписи",
      block0.enabled === 1 && block0.eyebrow === siteConfig.care.eyebrow && block0.heading === siteConfig.care.heading && block0.intro === siteConfig.care.intro && block0.media_id === photoRow?.id && photoRow?.source === "static_demo" && block0.media_alt === null,
      JSON.stringify(block0)
    );
    const placed0 = hc.listHomeCarePlacements();
    check("места: те же услуги по порядку, свой текст — дословно описания из конфига, все показываются (hidden = 0)", JSON.stringify(placed0) === JSON.stringify(configItems.map((i) => ({ serviceId: i.serviceId, teaser: i.description, hidden: false }))), JSON.stringify(placed0));
    check("строки размещений — только service_id, группа пустая, места 0..3", q<{ hotel_amenity_id: number | null; group_key: string; sort_order: number }>("SELECT hotel_amenity_id, group_key, sort_order FROM showcase_placements WHERE block = 'home_care' ORDER BY sort_order").every((r, i) => r.hotel_amenity_id === null && r.group_key === "" && r.sort_order === i));
    const site0 = getHomeCare();
    check("сайт: блок показан, четыре пункта", site0 !== null && site0.items.length === 4);
    check(
      "заголовки пунктов — публичные заголовки услуг (принятое изменение двух заголовков)",
      JSON.stringify(site0?.items.map((i) => i.title)) === JSON.stringify(["Завтрак без спешки", "На связи 24/7", "Парковка для гостей", "Быстрый Wi-Fi"]),
      JSON.stringify(site0?.items.map((i) => i.title))
    );
    check(
      "описания пунктов — дословно из конфига",
      JSON.stringify(site0?.items.map((i) => i.description)) === JSON.stringify(siteConfig.care.items.map((i) => i.description)),
      JSON.stringify(site0?.items.map((i) => i.description))
    );
    check("фото блока: адрес из конфига, подпись — заголовок блока", site0?.image.src === photoPath && site0.image.alt === siteConfig.care.heading);

    const fresh = fpOf(db);
    const raw = new Database(DB_FILE);
    const rowsBefore = db.prepare("SELECT (SELECT COUNT(*) FROM media) m, (SELECT COUNT(*) FROM legacy_handoff) h").get();
    handoffHomeCare(raw);
    check("повторное открытие ничего не пишет", fpOf(db) === fresh && JSON.stringify(db.prepare("SELECT (SELECT COUNT(*) FROM media) m, (SELECT COUNT(*) FROM legacy_handoff) h").get()) === JSON.stringify(rowsBefore));
    const doctored = { ...siteConfig.care, heading: "Другой заголовок", items: [{ title: "Неизвестный пункт", description: "x" }] };
    check("метка есть — конфиг не читается вовсе (даже противоречивый)", caught(() => handoffHomeCare(raw, doctored)) === null && fpOf(db) === fresh);

    // база «как на сервере»: переход не сделан, строк блока нет
    const serverLike = copyDb("server-like");
    unswitch(serverLike);
    withRaw(serverLike, (conn) => handoffHomeCare(conn));
    check("база без блока и метки: переход даёт то же, что при первом открытии", withRaw(serverLike, fpOf) === fresh && withRaw(serverLike, markerOf));

    // существующие строки без метки
    const adopt = copyDb("adopt");
    unswitch(adopt);
    withRaw(adopt, (conn) => {
      const insert = conn.prepare("INSERT INTO showcase_placements (block, group_key, service_id, sort_order) VALUES ('home_care', '', ?, ?)");
      CONFIG_IDS.forEach((id, index) => insert.run(id, index));
    });
    const adoptIds = withRaw(adopt, (conn) => JSON.stringify(conn.prepare("SELECT id, service_id FROM showcase_placements WHERE block = 'home_care' ORDER BY sort_order").all()));
    withRaw(adopt, (conn) => handoffHomeCare(conn));
    check(
      "строки совпали с выводом из конфига: сохранены (те же id), дописан свой текст, метка поставлена",
      withRaw(adopt, (conn) => JSON.stringify(conn.prepare("SELECT id, service_id FROM showcase_placements WHERE block = 'home_care' ORDER BY sort_order").all())) === adoptIds && withRaw(adopt, fpOf) === fresh && withRaw(adopt, markerOf)
    );

    const refusals: [string, (conn: Database.Database) => void, (conn: Database.Database) => void][] = [
      [
        "размещения блока в другом порядке",
        (conn) => {
          const insert = conn.prepare("INSERT INTO showcase_placements (block, group_key, service_id, sort_order) VALUES ('home_care', '', ?, ?)");
          [...CONFIG_IDS].reverse().forEach((id, index) => insert.run(id, index));
        },
        (conn) => handoffHomeCare(conn),
      ],
      [
        "размещение блока на возможность отеля",
        (conn) => {
          const amenity = conn.prepare("SELECT id FROM hotel_amenities ORDER BY id LIMIT 1").get() as { id: number } | undefined;
          conn.prepare("INSERT INTO showcase_placements (block, group_key, service_id, hotel_amenity_id, sort_order) VALUES ('home_care', '', NULL, ?, 0)").run(amenity?.id ?? 1);
        },
        (conn) => handoffHomeCare(conn),
      ],
      [
        "строка настроек уже есть, метки нет",
        (conn) => {
          conn.prepare("INSERT INTO home_care_block (id, enabled, heading) VALUES (1, 0, 'Чужой')").run();
        },
        (conn) => handoffHomeCare(conn),
      ],
      [
        "пункт конфига без услуги",
        () => {},
        (conn) => handoffHomeCare(conn, { ...siteConfig.care, items: [{ title: "Неизвестный пункт", description: "x" }, ...siteConfig.care.items.slice(0, 3)] }),
      ],
      [
        "услуги пункта нет в базе",
        () => {},
        (conn) =>
          handoffHomeCare(conn, siteConfig.care, undefined, {
            ...servicePublicMigration,
            amenityServices: servicePublicMigration.amenityServices.map((m) => (m.amenity === "Парковка для гостей" ? { ...m, serviceId: "svc_missing" } : m)),
          }),
      ],
      [
        "у блока в конфиге нет фото",
        () => {},
        (conn) => handoffHomeCare(conn, { ...siteConfig.care, image: "" }),
      ],
    ];
    for (const [name, prepare, run] of refusals) {
      const file = copyDb("refuse");
      unswitch(file);
      withRaw(file, prepare);
      const was = withRaw(file, (conn) => fpOf(conn) + JSON.stringify(conn.prepare("SELECT COUNT(*) n FROM media").get()));
      const error = withRaw(file, (conn) => caught(() => run(conn)));
      const now = withRaw(file, (conn) => fpOf(conn) + JSON.stringify(conn.prepare("SELECT COUNT(*) n FROM media").get()));
      check(`отказ — ${name}: исключение, в базе ничего не изменилось, метки нет`, error instanceof HomeCareHandoffRefusal && now === was && !withRaw(file, markerOf), String(error));
      fs.rmSync(file, { force: true });
    }
    // метку потеряли, строки остались: не перезаписывать
    {
      const file = copyDb("lost-marker");
      withRaw(file, (conn) => conn.prepare("DELETE FROM legacy_handoff WHERE key = 'home_care'").run());
      const was = withRaw(file, fpOf);
      const error = withRaw(file, (conn) => caught(() => handoffHomeCare(conn)));
      check("метка потеряна, настройки блока остались: отказ, ничего не перезаписано", error instanceof HomeCareHandoffRefusal && withRaw(file, fpOf) === was && !withRaw(file, markerOf));
    }

    // восемь открытий разом
    {
      const file = copyDb("eight");
      unswitch(file);
      const runs = await Promise.all(Array.from({ length: 8 }, () => runChild(["--child-open"], { ...env, DATABASE_PATH: file })));
      check("восемь открытий разом: все без ошибок", runs.every((r) => r.code === 0), runs.map((r) => r.err.slice(-200)).join("|"));
      check("и дают один переход: те же строки, одна метка", withRaw(file, fpOf) === fresh && withRaw(file, (conn) => (conn.prepare("SELECT COUNT(*) n FROM legacy_handoff WHERE key = 'home_care'").get() as { n: number }).n) === 1);
    }

    // ── 2. сайт ──
    console.log("\n2. Сайт: доступность, недоступность и восстановление, fallback:");
    const order0 = JSON.stringify(hc.listHomeCarePlacements().map((p) => p.serviceId));
    check("все четыре услуги доступны гостю", JSON.stringify(itemsOf()) === JSON.stringify(CONFIG_IDS));
    const adminState = () => getHomeCareAdminState();
    check("экран: «Выбрано 4», «Доступно 4», причин скрытия нет", adminState().items.length === 4 && adminState().availableCount === 4 && adminState().hiddenReasons.length === 0);

    const steps: [string, () => void, string[] | null, number][] = [
      ["4 доступных", () => {}, CONFIG_IDS, 4],
      ["скрыта обычная (Wi-Fi): 3", () => setVisible("svc_amenity_wifi", false), ["breakfast", "svc_amenity_support", "svc_amenity_parking"], 3],
      ["скрыта ключевая (на связи): 2 — блок ещё показан", () => setVisible("svc_amenity_support", false), ["breakfast", "svc_amenity_parking"], 2],
      ["скрыта ключевая (парковка): остаётся 1 — блока нет", () => setVisible("svc_amenity_parking", false), null, 1],
      ["скрыт завтрак: 0 — блока нет", () => setVisible("breakfast", false), null, 0],
    ];
    for (const [name, apply, expected, count] of steps) {
      apply();
      check(`${name}: на сайте ${JSON.stringify(itemsOf())}, на экране доступно ${adminState().availableCount}`, JSON.stringify(itemsOf()) === JSON.stringify(expected) && adminState().availableCount === count, JSON.stringify(itemsOf()));
      check("  размещения все на месте, порядок прежний", JSON.stringify(hc.listHomeCarePlacements().map((p) => p.serviceId)) === order0 && adminState().items.length === 4);
    }
    check("при 0 причина на экране — «нет доступных услуг»", adminState().hiddenReasons.some((r) => r.includes("нет доступных услуг")));
    const hiddenState = adminState();
    check(
      "у скрытой услуги точная причина: «Услуга скрыта с сайта»; у недоступных нет подмены",
      hiddenState.candidates.find((c) => c.id === "breakfast")?.reason === "Услуга скрыта с сайта" && hiddenState.candidates.find((c) => c.id === "breakfast")?.available === false
    );
    for (const id of ["svc_amenity_wifi", "svc_amenity_support", "svc_amenity_parking", "breakfast"]) setVisible(id, true);
    check("видимость вернули — услуги возвращаются на свои места", JSON.stringify(itemsOf()) === JSON.stringify(CONFIG_IDS));

    // ключевая «0 или 2–4»: одна оставшаяся ключевая не видна гостю, даже если показ включён
    for (const id of ["svc_amenity_support", "svc_amenity_parking", "transfer"]) setVisible(id, false);
    const keyOnly = adminState();
    const breakfastCandidate = keyOnly.candidates.find((c) => c.id === "breakfast");
    check(
      "ключевая «0 или 2–4»: единственная ключевая гостю не видна, причина называет блок «Ключевые услуги»",
      breakfastCandidate?.available === false && /Ключевые услуги/.test(breakfastCandidate.reason ?? "") && !itemsOf()?.includes("breakfast"),
      breakfastCandidate?.reason ?? ""
    );
    for (const id of ["svc_amenity_support", "svc_amenity_parking", "transfer"]) setVisible(id, true);

    // скрытая категория обычной
    updateServiceCategory("hotel", { enabled: false });
    check(
      "скрытая категория обычной услуги: на сайте её нет, причина — категория скрыта",
      !itemsOf()?.includes("svc_amenity_wifi") && /категория скрыта/.test(adminState().candidates.find((c) => c.id === "svc_amenity_wifi")?.reason ?? ""),
      adminState().candidates.find((c) => c.id === "svc_amenity_wifi")?.reason ?? ""
    );
    updateServiceCategory("hotel", { enabled: true });
    check("категорию вернули — услуга на месте", JSON.stringify(itemsOf()) === JSON.stringify(CONFIG_IDS));

    // fallback текста
    must(save({ items: CONFIG_IDS.map((serviceId) => ({ serviceId, teaser: null })) }));
    const cards = new Map(getKeyServiceCards().map((card) => [card.id, card.description]));
    const wifiInternal = one<{ description: string }>("SELECT description FROM services WHERE id = 'svc_amenity_wifi'")!.description;
    const fb = getHomeCare()!;
    const expectedFallback = (id: string) => {
      const d = cards.get(id);
      return d && d.length <= HOME_CARE_LIMITS.fallbackMax ? d : undefined;
    };
    check(
      "без своего текста: ключевая — текст карточки, если не длиннее 120; длиннее — без описания (не обрезается)",
      CONFIG_IDS.slice(0, 3).every((id) => fb.items.find((i) => i.id === id)?.description === expectedFallback(id)),
      JSON.stringify(fb.items)
    );
    check("в данных есть и подставленные, и «слишком длинные» тексты (проверка не пустая)", CONFIG_IDS.slice(0, 3).some((id) => expectedFallback(id) !== undefined) && CONFIG_IDS.slice(0, 3).some((id) => cards.get(id) !== undefined && expectedFallback(id) === undefined));
    check(
      "обычная без своего текста — без описания; внутреннее описание услуги не публикуется",
      fb.items.find((i) => i.id === "svc_amenity_wifi")?.description === undefined && !JSON.stringify(getHomeCare()).includes(wifiInternal) && wifiInternal.length > 0
    );
    const tooLong = adminState().candidates.find((c) => cards.get(c.id) && (cards.get(c.id)?.length ?? 0) > HOME_CARE_LIMITS.fallbackMax);
    check("на экране: для длинного публичного текста — признак «не подставляется»", tooLong?.fallbackTooLong === true && tooLong.publicTeaser === null);
    must(save({ items: CONFIG_IDS.map((serviceId, i) => ({ serviceId, teaser: i === 2 ? "  Свой текст  " : null })) }));
    check("свой текст важнее публичного, края обрезаются", getHomeCare()!.items.find((i) => i.id === "svc_amenity_parking")?.description === "Свой текст");
    must(save({ items: CONFIG_IDS.map((serviceId) => ({ serviceId, teaser: "   " })) }));
    check("пустой (пробелы) свой текст — как нет своего: сохранён NULL", q<{ teaser: string | null }>("SELECT teaser FROM showcase_placements WHERE block = 'home_care'").every((r) => r.teaser === null));

    // расширенная
    {
      const created = svc.createService({ name: "Особая главная", description: "Внутреннее описание особой", price: 0, unit: "once" });
      svc.updateService(created.id, { public: { representation: "expanded", visible: false } });
      fillExpandedContent(db, created.id);
      const shown = svc.updateService(created.id, { public: { visible: true } });
      check("фикстура: расширенная услуга опубликована", shown.ok && getExpandedPromos().length >= 1);
      must(save({ items: [created.id, "svc_amenity_support", "svc_amenity_parking"].map((serviceId) => ({ serviceId, teaser: null })) }));
      const expandedItem = getHomeCare()?.items.find((i) => i.id === created.id);
      check("расширенная: заголовок — заголовок промо, описание — текст промо (короткий публичный)", expandedItem?.title === "Особая главная" && expandedItem.description === "Текст промо", JSON.stringify(expandedItem));
      check("внутреннее описание расширенной не публикуется", !JSON.stringify(getHomeCare()).includes("Внутреннее описание особой"));
      check("тип услуги значения не имеет: три разных типа в одном блоке", itemsOf()?.length === 3);
      // вернуть состав
      must(save({ items: CONFIG_IDS.map((serviceId) => ({ serviceId, teaser: null })) }));
      svc.updateService(created.id, { public: { visible: false } });
    }

    // условия показа блока
    const reasonsOf = () => adminState().hiddenReasons.join("; ");
    must(save({ enabled: false }));
    check("показ выключен: блока нет, настройки хранятся, причина видна", getHomeCare() === null && adminState().items.length === 4 && /показ блока выключен/.test(reasonsOf()));
    must(save({ enabled: true, heading: "   " }));
    check("пустой заголовок: сохранено, блока нет, причина — «нет заголовка»", getHomeCare() === null && /нет заголовка/.test(reasonsOf()));
    must(save({ heading: "Заголовок" }));
    must(save({ photo: null }));
    check("нет фото: сохранено, блока нет, причина — «нет фото»", getHomeCare() === null && /нет фото/.test(reasonsOf()));
    const photoId = photoRow!.id;
    must(save({ photo: { mediaId: photoId, alt: null } }));
    check("всё есть — блок показан; необязательные надзаголовок и вводный текст пусты", (() => { must(save({ eyebrow: null, intro: null })); const b = getHomeCare(); return b !== null && b.eyebrow === undefined && b.intro === undefined && b.heading === "Заголовок"; })());

    // ── 3. запись ──
    console.log("\n3. Запись: версия, состав, отказы без записи:");
    const wasFp = fpOf(db);
    const staleVersion = version();
    must(save({ heading: "Новый заголовок" }));
    const afterA = fpOf(db);
    const staleSave = hc.saveHomeCare({ enabled: true, eyebrow: null, heading: "Из старой вкладки", intro: null, photo: { mediaId: photoId, alt: null }, items: hc.listHomeCarePlacements().map((p) => ({ serviceId: p.serviceId, teaser: p.teaser })) }, staleVersion);
    check("устаревшая версия (другая вкладка) — stale, база как после первой записи", !staleSave.ok && staleSave.error === "stale" && fpOf(db) === afterA);
    check("версия меняется при каждой записи", version() !== staleVersion && wasFp !== afterA);
    const notStale = save({ heading: "Заголовок" });
    check("запись с актуальной версией проходит и возвращает новую версию", notStale.ok && notStale.version === version());

    const base = () => ({ enabled: true, eyebrow: null, heading: "Заголовок", intro: null, photo: { mediaId: photoId, alt: null }, items: hc.listHomeCarePlacements().map((p) => ({ serviceId: p.serviceId, teaser: p.teaser })) });
    const refuse = (name: string, input: ReturnType<typeof base>, error: string) => {
      const was = fpOf(db);
      const r = hc.saveHomeCare(input, version());
      check(`отказ ${name}: ${error}, ничего не записано`, !r.ok && r.error === error && fpOf(db) === was, JSON.stringify(r));
    };
    refuse("пять услуг", { ...base(), items: [...CONFIG_IDS, "svc_amenity_luggage"].map((serviceId) => ({ serviceId, teaser: null })) }, "too_many");
    refuse("повтор", { ...base(), items: [CONFIG_IDS[0]!, CONFIG_IDS[0]!].map((serviceId) => ({ serviceId, teaser: null })) }, "duplicate");
    refuse("несуществующая услуга", { ...base(), items: [{ serviceId: "svc_net_takoj", teaser: null }] }, "not_found");
    refuse("слишком длинный заголовок", { ...base(), heading: "я".repeat(HOME_CARE_LIMITS.heading + 1) }, "text_too_long");
    refuse("слишком длинный свой текст", { ...base(), items: base().items.map((i, n) => (n === 1 ? { ...i, teaser: "я".repeat(HOME_CARE_LIMITS.teaser + 1) } : i)) }, "text_too_long");
    refuse("несуществующее фото", { ...base(), photo: { mediaId: 987654, alt: null } }, "media_missing");

    // новая услуга должна быть видна; уже стоящая недоступная остаётся
    setVisible("svc_amenity_luggage", false);
    refuse("новая услуга, которую гость не видит", { ...base(), items: [...base().items.slice(0, 3), { serviceId: "svc_amenity_luggage", teaser: null }] }, "unavailable");
    setVisible("svc_amenity_luggage", true);
    const wasBeforeAdd = fpOf(db);
    const keepHidden = (() => {
      setVisible("svc_amenity_wifi", false);
      const r = hc.saveHomeCare({ ...base(), heading: "Заголовок 2" }, version());
      return r.ok;
    })();
    check("уже стоящая недоступная услуга остаётся при записи; её место и свой текст сохранены", keepHidden && hc.listHomeCarePlacements().some((p) => p.serviceId === "svc_amenity_wifi") && wasBeforeAdd !== fpOf(db));
    setVisible("svc_amenity_wifi", true);

    // атомарность: последний пункт недоступен новый → ничего не записано, даже заголовок
    {
      const was = fpOf(db);
      setVisible("svc_amenity_luggage", false);
      const r = hc.saveHomeCare({ ...base(), heading: "Не должно записаться", intro: "и это тоже", items: [...base().items.slice(0, 3), { serviceId: "svc_amenity_luggage", teaser: null }] }, version());
      setVisible("svc_amenity_luggage", true);
      check("атомарность: отказ по последнему пункту не оставляет ни заголовка, ни частичного состава", !r.ok && fpOf(db) === was);
    }
    // порядок и места 0..N−1
    {
      const reversed = [...CONFIG_IDS].reverse();
      must(save({ items: reversed.map((serviceId, i) => ({ serviceId, teaser: i === 0 ? "Первый" : null })) }));
      check(
        "порядок сохранён, места 0..N−1, текст пункта привязан к услуге",
        JSON.stringify(hc.listHomeCarePlacements().map((p) => p.serviceId)) === JSON.stringify(reversed) &&
          q<{ sort_order: number }>("SELECT sort_order FROM showcase_placements WHERE block = 'home_care' ORDER BY sort_order").map((r) => r.sort_order).join() === "0,1,2,3" &&
          hc.listHomeCarePlacements()[0]!.teaser === "Первый" &&
          JSON.stringify(itemsOf()) === JSON.stringify(reversed)
      );
      must(save({ items: CONFIG_IDS.map((serviceId) => ({ serviceId, teaser: null })) }));
      must(save({ items: CONFIG_IDS.slice(0, 2).map((serviceId) => ({ serviceId, teaser: null })) }));
      check("«Убрать с главной»: остаётся 2, места 0..1, строки убранных услуг удалены, услуги на месте", hc.listHomeCarePlacements().length === 2 && CONFIG_IDS.every((id) => one("SELECT 1 FROM services WHERE id = ?", id) !== undefined));
      must(save({ items: CONFIG_IDS.map((serviceId) => ({ serviceId, teaser: null })) }));
    }

    // две вкладки: гонка процессов на одной версии
    {
      const startAt = Date.now() + 7000;
      const runs = await Promise.all(["Вкладка-А", "Вкладка-Б"].map((h) => runChild([`--child-save=${encodeURIComponent(h)}@${startAt}`], env)));
      const results = runs.map((r) => {
        try {
          return JSON.parse(r.out) as { ok: boolean; error?: string };
        } catch {
          return { ok: false, error: `вывод: ${r.out} ${r.err.slice(-200)}` };
        }
      });
      check("гонка двух процессов на одной версии: ровно одна запись прошла, другая — stale", results.filter((r) => r.ok).length === 1 && results.filter((r) => r.error === "stale").length === 1, JSON.stringify(results));
      const heading = hc.readHomeCareRow()!.heading;
      check("в базе — заголовок победителя, без смеси", heading === "Вкладка-А" || heading === "Вкладка-Б", String(heading));
      must(save({ heading: "Заголовок" }));
    }

    // ── 4. независимость ──
    console.log("\n4. Независимость блока, /services и заявки:");
    {
      const servicesBefore = snapshotServices();
      const publicBefore = publicSnapshot();
      must(save({ items: [CONFIG_IDS[2]!, CONFIG_IDS[0]!].map((serviceId) => ({ serviceId, teaser: "Другой" })) }));
      must(save({ enabled: false }));
      must(save({ enabled: true, items: CONFIG_IDS.map((serviceId) => ({ serviceId, teaser: null })), heading: "Другой заголовок" }));
      check("запись блока не меняет таблицу services", snapshotServices() === servicesBefore);
      check("и публичные читатели услуг, и список услуг формы заявки", publicSnapshot() === publicBefore);
      must(save({ heading: "Заголовок" }));
      const homeBefore = JSON.stringify(getHomeCare());
      db.prepare("UPDATE services SET is_active = 0 WHERE id = 'breakfast'").run();
      db.prepare("UPDATE services SET price = price + 100 WHERE id = 'breakfast'").run();
      check("заявка не влияет: услуга снята с предложения в форме и цена изменена — блок тот же", JSON.stringify(getHomeCare()) === homeBefore);
      db.prepare("UPDATE services SET is_active = 1, price = price - 100 WHERE id = 'breakfast'").run();
      check("«Убрать с главной» не удаляет услугу и не меняет её показ на /services", (() => { const p = publicSnapshot(); must(save({ items: CONFIG_IDS.slice(0, 2).map((serviceId) => ({ serviceId, teaser: null })) })); const same = publicSnapshot() === p && CONFIG_IDS.every((id) => one("SELECT 1 FROM services WHERE id = ?", id)); must(save({ items: CONFIG_IDS.map((serviceId) => ({ serviceId, teaser: null })) })); return same; })());
    }

    // ── 5. удаление услуги ──
    console.log("\n5. Удаление услуги:");
    {
      const laundry = "svc_amenity_laundry";
      check("фикстура: услуга без истории заявок", one("SELECT 1 FROM bookings, json_each(bookings.upsell_ids) j WHERE j.value = ?", laundry) === undefined);
      must(save({ items: [...CONFIG_IDS.slice(0, 3), laundry].map((serviceId) => ({ serviceId, teaser: null })) }));
      check("услуга выбрана на главной — удалить нельзя (on_home), ничего не удалено", svc.deleteService(laundry) === "on_home" && one("SELECT 1 FROM services WHERE id = ?", laundry) !== undefined && hc.listHomeCarePlacements().length === 4);
      must(save({ enabled: false }));
      check("блок выключен — всё равно нельзя", svc.deleteService(laundry) === "on_home");
      must(save({ enabled: true, items: CONFIG_IDS.map((serviceId) => ({ serviceId, teaser: null })) }));
      check("убрана с главной — удаляется, размещений услуги нет", svc.deleteService(laundry) === "ok" && one("SELECT 1 FROM showcase_placements WHERE service_id = ?", laundry) === undefined);
      check("услуга главной, которую упоминал конфиг, по-прежнему защищена (завтрак)", svc.deleteService("breakfast") !== "ok" && one("SELECT 1 FROM services WHERE id = 'breakfast'") !== undefined);
      check("описание услуги в редакторе: onHome", svc.getServiceForAdmin("breakfast")?.onHome === true && svc.getServiceForAdmin("svc_amenity_luggage")?.onHome === false);
    }

    // ── 6. media C7 ──
    console.log("\n6. Media C7: реестр, подпись места, корзина, уборка, резервная копия:");
    {
      check("реестр: home_care_block.media_id", MEDIA_REFERENCES.some((r) => r.table === "home_care_block" && r.column === "media_id"));
      const triggers = q<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'trigger' AND name LIKE 'trg_media_link_home_care_block_%'").map((t) => t.name).sort();
      check("защитные триггеры места показа созданы (вставка и правка)", triggers.length === 2, triggers.join());
      const p1 = await upload();
      const altBefore = one<{ alt: string | null }>("SELECT alt FROM media WHERE id = ?", p1.id)!.alt;
      must(save({ photo: { mediaId: p1.id, alt: "Подпись блока" } }));
      check("фото блока: место показа в реестре, подпись — у места, строка media не переподписана", mediaReferenceKeys(db, p1.id).join() === "home_care" && one<{ alt: string | null }>("SELECT alt FROM media WHERE id = ?", p1.id)!.alt === altBefore);
      check("на сайте — подпись места; пустая подпись → заголовок блока", getHomeCare()!.image.alt === "Подпись блока" && (() => { must(save({ photo: { mediaId: p1.id, alt: "  " } })); return getHomeCare()!.image.alt === "Заголовок"; })());
      check("демо-строка media прежнего фото блока не изменена (подпись пуста)", one<{ alt: string | null }>("SELECT alt FROM media WHERE id = ?", photoId)!.alt === null && !mediaReferenceKeys(db, photoId).includes("home_care"));

      const p2 = await upload();
      db.prepare("UPDATE media SET trashed_at = datetime('now') WHERE id = ?").run(p2.id);
      const was = fpOf(db);
      const trashed = save({ photo: { mediaId: p2.id, alt: null } });
      check("фото из корзины — отказ media_trashed, ничего не записано", !trashed.ok && trashed.error === "media_trashed" && fpOf(db) === was);
      const sqlError = caught(() => db.prepare("UPDATE home_care_block SET media_id = ? WHERE id = 1").run(p2.id));
      check("и на уровне базы: триггер media_trashed для любого писателя", String(sqlError).includes("media_trashed") && fpOf(db) === was);

      const p3 = await upload();
      must(save({ photo: { mediaId: p3.id, alt: null } }));
      check("замена фото: прежнее перестало использоваться, новое — в реестре", mediaReferenceKeys(db, p1.id).length === 0 && mediaReferenceKeys(db, p3.id).join() === "home_care");
      check("«не используется» по тому же условию, что у уборки", one(`SELECT 1 FROM media WHERE id = ? AND ${unreferencedMediaSql("media.id")}`, p1.id) !== undefined && one(`SELECT 1 FROM media WHERE id = ? AND ${unreferencedMediaSql("media.id")}`, p3.id) === undefined);
      const report = runMediaCleanup(db, MEDIA, { apply: true });
      const mark = (id: number) => one<{ orphaned_at: string | null }>("SELECT orphaned_at FROM media WHERE id = ?", id)!.orphaned_at;
      check("уборка помечает прежнее фото как неиспользуемое и не трогает фото блока", mark(p1.id) !== null && mark(p3.id) === null && report.errors.length === 0, JSON.stringify(report.errors));
      must(save({ photo: { mediaId: p1.id, alt: null } }));
      check("возврат прежнего фото снимает пометку (триггер привязки)", mark(p1.id) === null);

      const outDir = path.join(workDir, "backups");
      fs.mkdirSync(outDir, { recursive: true });
      const backup = await createBackup({ db, mediaDir: MEDIA, outDir });
      const manifest = JSON.parse(fs.readFileSync(path.join(backup.dir, "manifest.json"), "utf8")) as { media: { file: string; state: string }[] };
      const fileOf = (mediaPath: string) => path.basename(mediaPath);
      check(
        "резервная копия: фото блока — «используется», замененное — «не привязано»",
        manifest.media.find((m) => m.file === fileOf(p1.path))?.state === "in_use" && manifest.media.find((m) => m.file === fileOf(p3.path))?.state !== "in_use",
        JSON.stringify(manifest.media.map((m) => [m.file, m.state]))
      );
      must(save({ photo: { mediaId: photoId, alt: null } }));
    }

    // ── 8. предупреждение экрана о показе блока ──
    console.log("\n8. Предупреждение экрана: 0/1/2 доступных, выбранная скрытая, выключенный показ:");
    {
      const SELECTED = [...CONFIG_IDS];
      must(save({ enabled: true, heading: "Заголовок", photo: { mediaId: photoId, alt: null }, items: SELECTED.map((serviceId) => ({ serviceId, teaser: null })) }));
      // «Предупреждение по общему черновику»: считает то же, что читатель сайта
      const warningNow = (dirty = false) => {
        const state = adminState();
        return { state, text: homeCareWarning(state.hiddenReasons, dirty, state.hiddenReasons.length === 0), site: getHomeCare() };
      };
      const consistent = (name: string, w: ReturnType<typeof warningNow>) =>
        check(`${name}: предупреждение есть ровно тогда, когда блока нет на сайте`, (w.text !== null) === (w.site === null), JSON.stringify([w.text, w.site === null]));

      setVisible("svc_amenity_wifi", false);
      setVisible("svc_amenity_support", false);
      const two = warningNow();
      check("2 доступных из 4 выбранных: предупреждения нет, блок на сайте", two.state.availableCount === 2 && two.state.items.length === 4 && two.text === null && two.site?.items.length === 2, JSON.stringify(two.text));
      consistent("2 доступных", two);

      setVisible("svc_amenity_parking", false);
      const one = warningNow();
      check(
        "1 доступная из 4 выбранных (три скрыты): точный текст предупреждения",
        one.state.availableCount === 1 && one.text === "Блок не будет показан: доступна только 1 услуга. Для показа нужны минимум 2.",
        JSON.stringify(one.text)
      );
      consistent("1 доступная", one);
      check("неполный черновик с 1 доступной услугой сохранить можно (предупреждение, не запрет)", save({ heading: "Заголовок" }).ok);

      setVisible("breakfast", false);
      const zero = warningNow();
      check("0 доступных при 4 выбранных: точный текст предупреждения", zero.state.availableCount === 0 && zero.text === "Блок не будет показан: нет доступных услуг. Добавьте минимум 2.", JSON.stringify(zero.text));
      consistent("0 доступных", zero);
      check("и с 0 доступных сохранить можно", save({ heading: "Заголовок" }).ok);

      for (const id of ["breakfast", "svc_amenity_parking", "svc_amenity_support", "svc_amenity_wifi"]) setVisible(id, true);
      // выбрано 2, одна из них скрыта
      must(save({ items: ["breakfast", "svc_amenity_wifi"].map((serviceId) => ({ serviceId, teaser: null })) }));
      check("выбрано 2, обе доступны: предупреждения нет", warningNow().text === null && warningNow().site !== null);
      setVisible("svc_amenity_wifi", false);
      const twoSelected = warningNow();
      check(
        "выбрано 2, одна скрыта: предупреждение по доступным, а не по выбранным",
        twoSelected.state.items.length === 2 && twoSelected.state.availableCount === 1 && twoSelected.text === "Блок не будет показан: доступна только 1 услуга. Для показа нужны минимум 2.",
        JSON.stringify(twoSelected.text)
      );
      consistent("выбрано 2, одна скрыта", twoSelected);
      setVisible("svc_amenity_wifi", true);

      // выключенный показ и прочие причины — не обещаем показ по числу услуг
      must(save({ items: CONFIG_IDS.map((serviceId) => ({ serviceId, teaser: null })), enabled: false }));
      const off = warningNow();
      check("4 доступных, показ выключен: предупреждение про выключенный показ, не про число", off.text === "Блок не будет показан: показ блока выключен." && off.site === null, JSON.stringify(off.text));
      must(save({ enabled: true, heading: null }));
      const noHeading = warningNow();
      check("4 доступных, нет заголовка: причина — заголовок", noHeading.text === "Блок не будет показан: нет заголовка." && noHeading.site === null, JSON.stringify(noHeading.text));
      must(save({ heading: "Заголовок", photo: null }));
      check("4 доступных, нет фото: причина — фото", warningNow().text === "Блок не будет показан: нет фото.");
      must(save({ photo: { mediaId: photoId, alt: null } }));
      check("всё в порядке: предупреждения нет", warningNow().text === null && warningNow().site !== null);
      const multi = homeCareWarning(["показ блока выключен", "нет заголовка"], false, true);
      check("несколько причин перечисляются в одном предупреждении", multi === "Блок не будет показан: показ блока выключен; нет заголовка.", String(multi));

      // несохранённые изменения: это результат после сохранения, текущее состояние названо отдельно
      const draftWarning = homeCareWarning(one.state.hiddenReasons, true, true);
      check(
        "несохранённое: «После сохранения…» и текущее состояние опубликованного блока названо отдельно",
        draftWarning !== null && draftWarning.startsWith("После сохранения блок не будет показан:") && draftWarning.includes("сейчас на сайте блок показан") && draftWarning !== one.text,
        String(draftWarning)
      );
      check("то же, когда опубликованного блока уже нет", (homeCareWarning(one.state.hiddenReasons, true, false) ?? "").includes("сейчас на сайте блока нет"));
      check("нет причин — нет предупреждения, и в черновике тоже", homeCareWarning([], false, true) === null && homeCareWarning([], true, true) === null);
    }

    raw.close();

    // ── 7. HTTP ──
    http: {
      if (SKIP_HTTP) break http;
      console.log(`\n7. Меню, страница, ручка и главная по HTTP (${PROD ? "next build + next start" : "next dev"}):`);
      const port = await freePort();
      const distDir = path.join("tmp", PROD ? "home-care-build" : "home-care-dev", "next");
      const serverEnv: NodeJS.ProcessEnv = { ...env, PUBLIC_SITE_URL: `http://127.0.0.1:${port}`, PANORAMA_CHECK_DIST_DIR: distDir, ...(PROD ? { NODE_ENV: "production" } : {}) };
      delete serverEnv.NODE_OPTIONS;
      const bin = path.join(process.cwd(), "node_modules", ".bin", "next");
      if (PROD) {
        const build = spawnSync(bin, ["build"], { env: serverEnv, encoding: "utf-8", maxBuffer: 64 * 1024 * 1024 });
        check("next build без ошибок", build.status === 0, `${build.stdout?.slice(-1500)}\n${build.stderr?.slice(-1500)}`);
        if (build.status !== 0) throw new Error("сборка не прошла");
      }
      let serverLog = "";
      server = spawn(bin, [PROD ? "start" : "dev", "-p", String(port), "-H", "127.0.0.1"], { env: serverEnv, detached: true });
      server.stdout?.on("data", (chunk) => (serverLog += chunk));
      server.stderr?.on("data", (chunk) => (serverLog += chunk));
      const deadline = Date.now() + 120_000;
      let up = false;
      while (Date.now() < deadline && server.exitCode === null && !up) {
        up = /Ready in/.test(serverLog) && (await request(port, "GET", "/robots.txt").then((r) => r.status === 200, () => false));
        if (!up) await sleep(500);
      }
      if (!up) throw new Error(`сервер не поднялся\n${serverLog.slice(-2000)}`);

      const putBody = (over: Record<string, unknown> = {}) => ({
        expectedVersion: version(),
        enabled: true,
        eyebrow: "НАДЗАГОЛОВОК-HTTP",
        heading: "Заголовок-HTTP",
        intro: "Вводный-HTTP",
        photo: { mediaId: photoId, alt: null },
        items: CONFIG_IDS.map((serviceId) => ({ serviceId, teaser: serviceId === "svc_amenity_wifi" ? "Текст-HTTP" : null })),
        ...over,
      });

      const anonPage = await request(port, "GET", "/admin/services/home");
      check("без входа страница — перенаправление на вход", anonPage.status >= 300 && anonPage.status < 400 && /\/admin\/login/.test(anonPage.location ?? ""), `${anonPage.status} ${anonPage.location}`);
      const anonPut = await request(port, "PUT", "/api/admin/services/home-care", putBody());
      check("ручка без входа — 401, ничего не записано", anonPut.status === 401 && hc.readHomeCareRow()!.heading !== "Заголовок-HTTP");
      const login = await request(port, "POST", "/api/admin/auth/login", ADMIN);
      check("вход владельца", login.status === 200 && cookie !== "", String(login.status));

      const page = await request(port, "GET", "/admin/services/home");
      const t = text(page.body);
      check("страница «На главной» открывается", page.status === 200, String(page.status));
      check(
        "страница: заголовок, переключатель, поля, фото, счётчики «Выбрано 4 из 4» и «Доступно для показа 4», сохранение",
        /Сервис и забота на главной/.test(t) && t.includes("Показывать блок на главной") && t.includes("Надзаголовок") && t.includes("Вводный текст") && t.includes("Основное фото блока") && t.includes("Выбрано 4 из 4") && t.includes("Доступно для показа 4") && t.includes("Сохранить изменения") && t.includes("Отменить"),
        t.slice(0, 300)
      );
      check("в списке 4 ручки перетаскивания, 4 «Убрать с главной», кнопка добавления выключена (предел 4)", (page.body.match(/aria-label="Перетащить: /g) ?? []).length === 4 && (t.match(/Убрать с главной/g) ?? []).length >= 4 && /<button[^>]*disabled=""[^>]*>\s*\+ Добавить услугу/.test(page.body) && /Выбрано максимум — 4/.test(t));
      check("подпись ссылки: «Все услуги отеля» ведёт на страницу «Услуги» и не настраивается", /Все услуги отеля/.test(t));
      check("бейдж доступной услуги — «Доступна для блока», обещания «Видна гостям» нет; предупреждения при 4 доступных нет", (t.match(/Доступна для блока/g) ?? []).length === 4 && !t.includes("Видна гостям") && !t.includes("Блок не будет показан"), t.slice(0, 200));
      for (const id of ["svc_amenity_wifi", "svc_amenity_support", "svc_amenity_parking"]) setVisible(id, false);
      const warnPage = text((await request(port, "GET", "/admin/services/home")).body);
      for (const id of ["svc_amenity_wifi", "svc_amenity_support", "svc_amenity_parking"]) setVisible(id, true);
      check(
        "страница при одной доступной из четырёх выбранных: заметное предупреждение, счётчики «Выбрано 4 из 4» и «Доступно для показа 1», «Недоступна для блока»",
        warnPage.includes("Блок не будет показан: доступна только 1 услуга. Для показа нужны минимум 2.") && warnPage.includes("Выбрано 4 из 4") && warnPage.includes("Доступно для показа 1") && (warnPage.match(/Недоступна для блока/g) ?? []).length === 3,
        warnPage.slice(0, 300)
      );
      check("меню: подпункт «На главной» есть и он единственный текущий; «Все услуги» не отмечен", JSON.stringify(activeLinks(page.body)) === JSON.stringify(["На главной"]) && text(page.body).includes("Страница «Услуги»"), JSON.stringify(activeLinks(page.body)));
      const allPage = await request(port, "GET", "/admin/services");
      const sitePage = await request(port, "GET", "/admin/services/site-page");
      const editorPage = await request(port, "GET", "/admin/services/breakfast");
      check("на остальных экранах «Услуг» подсветка прежняя: «Все услуги», «Страница «Услуги»», редактор → «Все услуги»", JSON.stringify(activeLinks(allPage.body)) === JSON.stringify(["Все услуги"]) && JSON.stringify(activeLinks(sitePage.body)) === JSON.stringify(["Страница «Услуги»"]) && JSON.stringify(activeLinks(editorPage.body)) === JSON.stringify(["Все услуги"]));
      check("подменю раздела «Услуги» раскрыто на новом экране", /aria-expanded="true" aria-controls="[^"]*" aria-label="[^"]*подменю «Услуги»"/.test(page.body));

      const noScripts = (html: string) => text(html.replace(/<script[\s\S]*?<\/script>/g, ""));
      const servicesBefore = noScripts((await request(port, "GET", "/services")).body);
      const ok = await request(port, "PUT", "/api/admin/services/home-care", putBody());
      check("PUT с актуальной версией — 200 и новая версия", ok.status === 200 && ok.json.ok === true && ok.json.version === version(), JSON.stringify(ok.json));
      const home = text((await request(port, "GET", "/")).body);
      check(
        "главная: надзаголовок, заголовок, вводный текст, пункты (публичные заголовки), свой текст и ссылка «Все услуги отеля»",
        home.includes("НАДЗАГОЛОВОК-HTTP") && home.includes("Заголовок-HTTP") && home.includes("Вводный-HTTP") && home.includes("Быстрый Wi-Fi") && home.includes("Текст-HTTP") && home.includes("Завтрак без спешки") && home.includes("Все услуги отеля"),
        home.slice(0, 200)
      );
      const servicesAfter = noScripts((await request(port, "GET", "/services")).body);
      const firstDiff = servicesAfter === servicesBefore ? -1 : [...servicesBefore].findIndex((ch, i) => ch !== servicesAfter[i]);
      check("страница /services после записи блока не изменилась", firstDiff === -1, `${servicesBefore.slice(Math.max(0, firstDiff - 60), firstDiff + 100)} ≠ ${servicesAfter.slice(Math.max(0, firstDiff - 60), firstDiff + 100)}`);
      const stale = await request(port, "PUT", "/api/admin/services/home-care", putBody({ expectedVersion: "-1" }));
      check("устаревшая версия — 409 stale, база не изменилась", stale.status === 409 && stale.json.error === "stale" && hc.readHomeCareRow()!.heading === "Заголовок-HTTP", JSON.stringify(stale.json));
      const extra = await request(port, "PUT", "/api/admin/services/home-care", { ...putBody(), лишнее: 1 });
      check("лишний ключ — 400 invalid_input", extra.status === 400 && extra.json.error === "invalid_input");
      const many = await request(port, "PUT", "/api/admin/services/home-care", putBody({ items: [...CONFIG_IDS, "svc_amenity_luggage"].map((serviceId) => ({ serviceId, teaser: null })) }));
      check("пять услуг — 400 too_many", many.status === 400 && many.json.error === "too_many");
      setVisible("svc_amenity_luggage", false);
      const unavailable = await request(port, "PUT", "/api/admin/services/home-care", putBody({ items: [...CONFIG_IDS.slice(0, 3), "svc_amenity_luggage"].map((serviceId) => ({ serviceId, teaser: null })) }));
      setVisible("svc_amenity_luggage", true);
      check("новая невидимая услуга — 400 unavailable", unavailable.status === 400 && unavailable.json.error === "unavailable" && unavailable.json.id === "svc_amenity_luggage", JSON.stringify(unavailable.json));
      const off = await request(port, "PUT", "/api/admin/services/home-care", putBody({ enabled: false }));
      const homeOff = text((await request(port, "GET", "/")).body);
      check("показ выключен — 200, на главной блока нет", off.status === 200 && !homeOff.includes("Заголовок-HTTP") && !homeOff.includes("Все услуги отеля"));
      const del = await request(port, "DELETE", "/api/admin/services/svc_amenity_parking");
      check("удаление услуги, выбранной в блоке, — 409 on_home", del.status === 409 && del.json.error === "on_home", JSON.stringify(del.json));
      await request(port, "PUT", "/api/admin/services/home-care", putBody({ enabled: true }));
      check("в журнале сервера нет необработанных ошибок", !/unhandled|TypeError|ReferenceError|UnhandledPromiseRejection|Hydration/i.test(serverLog), serverLog.split("\n").filter((l) => /unhandled|Error/i.test(l)).slice(0, 3).join(" | "));
    }
  } finally {
    if (server?.pid && server.exitCode === null) {
      try {
        process.kill(-server.pid, "SIGTERM");
      } catch {
        // уже завершился
      }
    }
    await sleep(500);
    check("рабочие базы не изменены", JSON.stringify(watched.map(stamp)) === JSON.stringify(before.dbs), JSON.stringify(watched.map(stamp)));
    check("рабочие папки media не изменены", JSON.stringify(watchedMedia.map(listing)) === JSON.stringify(before.media));
    if (fs.readFileSync("tsconfig.json", "utf8") !== tsconfigBefore) {
      fs.writeFileSync("tsconfig.json", tsconfigBefore);
      console.log("  (tsconfig.json был дописан Next и возвращён)");
    }
    if (failures.length === 0) fs.rmSync(workDir, { recursive: true, force: true });
    else console.log(`\nВременная папка оставлена: ${workDir}`);
  }

  console.log(failures.length === 0 ? "\nВсё сходится." : `\nПровалов: ${failures.length}\n${failures.map((f) => ` - ${f}`).join("\n")}`);
  if (failures.length > 0) process.exit(1);
}

if (CHILD_OPEN) {
  childOpen().catch((error) => {
    process.stdout.write(JSON.stringify({ ok: false, error: String(error) }));
    process.exit(1);
  });
} else if (CHILD_SAVE) {
  childSave(CHILD_SAVE).catch((error) => {
    process.stdout.write(JSON.stringify({ ok: false, error: String(error) }));
    process.exit(1);
  });
} else {
  main().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
