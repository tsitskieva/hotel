import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";

/**
 * «Чем заняться» — каталог идей для поездки в базе и управление им (config/things-to-do.*.ts, lib/leisure*.ts,
 * lib/db/leisure*.ts, lib/homeLeisure.ts, components/leisure/**, components/admin/leisure/**, /api/admin/leisure/**):
 *
 *   npm run check:leisure                # сервер next dev
 *   npm run check:leisure -- --prod      # next build + next start
 *   npm run check:leisure -- --skip-http
 *
 * 1. студийное содержимое: настоящее проходит проверку, порча ловится; id не зависят от названия;
 * 2. факты: форматы («около 1,5 ч на машине»), диапазон, лимиты; правила черновика и публикации;
 * 3. представления: категории и фильтр, раскрытие 0/6/7/20, карта (нет ключа/координат — секции нет), объект отеля не на карте;
 * 4. кнопки: маршрут, «Связаться с гидом» только при собственном канале подразделения, иначе «Уточнить экскурсию»;
 * 5. база: набор перенесён (18 объектов, 12 видимых), запись объекта целиком (версия A → B → A, отказы ничего не пишут,
 *    публикация неполного объекта не прячет опубликованный), создание/удаление/порядок, выбор главной, гонка процессов;
 * 6. переход: новая база, замена нетронутого выбора (версия 0 + точный старый состав), сохранение выбора владельца,
 *    отказы без следов, метка, повтор, восемь открытий разом, обновление прежней базы по содержимому таблиц;
 * 7. медиа: реестр, подпись и авторство, триггеры, корзина, файлы и строки не теряются после неудачных записей;
 * 8. привязка гида: защита удаления контакта подразделения через DEPARTMENT_CONTACT_REFERENCES;
 * 9. исходники и файлы: одна интерактивная точка карточки, aria раскрытия, слои карты, авторство каждого файла;
 * 10. HTTP: страница, главная, /about, ручки (401, 403 Origin, 400, 409, 201, 200), скрытый объект и предупреждение.
 *
 * РАБОЧАЯ БАЗА И data/media НЕ ОТКРЫВАЮТСЯ: база и папка фото — во временной папке ОС (scripts/requireScratchDb.ts).
 * Падение — код 1.
 */

const CHILD_OPEN = process.argv.find((arg) => arg.startsWith("--child-open"));
const CHILD_RACE = process.argv.find((arg) => arg.startsWith("--child-race="));
const PROD = process.argv.includes("--prod");
const SKIP_HTTP = process.argv.includes("--skip-http");
const failures: string[] = [];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const TSX = path.join(process.cwd(), "node_modules", ".bin", "tsx");

function check(name: string, ok: boolean, detail = ""): void {
  console.log(`  ${ok ? "✓" : "✗"} ${name}${ok || !detail ? "" : ` — ${detail}`}`);
  if (!ok) failures.push(detail ? `${name}: ${detail}` : name);
}

// ── HTTP ─────────────────────────────────────────────────────────────────────

interface Reply {
  status: number;
  body: string;
  json: Record<string, unknown>;
  location: string | null;
}

let cookie = "";
function request(port: number, method: string, urlPath: string, body?: unknown, opts: { raw?: string; origin?: string | null; anon?: boolean } = {}): Promise<Reply> {
  const payload = opts.raw ?? (body === undefined ? "" : JSON.stringify(body));
  return new Promise((resolve, reject) => {
    const origin = opts.origin === undefined ? `http://127.0.0.1:${port}` : opts.origin;
    const req = http.request(
      {
        host: "127.0.0.1",
        port,
        method,
        path: urlPath,
        agent: false,
        headers: {
          ...(payload ? { "content-type": "application/json", "content-length": Buffer.byteLength(payload) } : {}),
          ...(cookie && !opts.anon ? { cookie } : {}),
          ...(origin ? { origin } : {}),
        },
      },
      (res) => {
        const parts: Buffer[] = [];
        res.on("data", (d) => parts.push(d));
        res.on("end", () => {
          const setCookie = res.headers["set-cookie"];
          if (setCookie && !opts.anon) cookie = setCookie.map((c) => c.split(";")[0]).join("; ");
          const raw = Buffer.concat(parts).toString("utf8");
          let json: Record<string, unknown> = {};
          try {
            json = JSON.parse(raw);
          } catch {
            // не JSON — страница
          }
          resolve({ status: res.statusCode ?? 0, body: raw, json, location: (res.headers.location as string | undefined) ?? null });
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

const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/\s+/g, " ").trim();

// ── дочерние процессы ────────────────────────────────────────────────────────

/** Открывает базу из DATABASE_PATH кодом сайта (переход при открытии) */
async function childOpen(): Promise<void> {
  await import("./requireScratchDb");
  await import("@/lib/db");
  process.stdout.write(JSON.stringify({ ok: true }));
  process.exit(0);
}

/** Гонка двух вкладок: оба читают версию, ждут общий старт и пишут своё. Спец: kind@startAt@payload */
async function childRace(spec: string): Promise<void> {
  const [kind, startAt, ...rest] = spec.slice("--child-race=".length).split("@");
  await import("./requireScratchDb");
  const { db } = await import("@/lib/db");
  const wait = () => {
    while (Date.now() < Number(startAt)) {
      // ждём общий старт, чтобы записи шли разом
    }
  };
  if (kind === "home") {
    const hl = await import("@/lib/db/homeLeisure");
    const raw = hl.readHomeLeisureRaw();
    wait();
    const ids = rest[0] ? rest[0].split(",") : [];
    const result = hl.saveHomeLeisure(ids, raw.version);
    process.stdout.write(JSON.stringify(result.ok ? { ok: true } : { ok: false, error: result.error }));
  } else {
    const { readPlaceRecord, updatePlace } = await import("@/lib/db/leisurePlaces");
    const [id, revision, title] = rest as [string, string, string];
    const record = readPlaceRecord(db, id)!;
    wait();
    const result = updatePlace(db, id, { ...patchOf(record), title }, Number(revision));
    process.stdout.write(JSON.stringify(result.ok ? { ok: true } : { ok: false, error: result.error }));
  }
  process.exit(0);
}

function runChild(args: string[], env: NodeJS.ProcessEnv): Promise<{ code: number | null; out: string; err: string }> {
  return new Promise((resolve) => {
    const proc = spawn(TSX, [path.join("scripts", "leisure-check.ts"), ...args], { env, stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    let err = "";
    proc.stdout.on("data", (d) => (out += d));
    proc.stderr.on("data", (d) => (err += d));
    proc.on("close", (code) => resolve({ code, out, err }));
  });
}

type Record_ = import("@/types/leisure").LeisurePlaceRecord;
type Patch = import("@/lib/db/leisurePlaces").LeisurePlacePatch;

/** Запись объекта → тело полной записи (то, что присылает редактор) */
function patchOf(record: Record_): Patch {
  return {
    kind: record.kind,
    title: record.title,
    summary: record.summary,
    description: record.description,
    note: record.note,
    primaryCategory: record.primaryCategory,
    extraCategories: record.extraCategories,
    coordinates: record.coordinates,
    cardLink: record.cardLink,
    cta: record.cta,
    facts: record.facts,
    photos: record.photos.map((p) => ({ mediaId: p.mediaId, alt: p.alt })),
    credits: record.photos.map((p) => ({ mediaId: p.mediaId, credit: p.credit })),
    published: record.published,
  };
}

// ── основная проверка ────────────────────────────────────────────────────────

async function main(): Promise<void> {
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "panorama-leisure-"));
  const DB_FILE = path.join(workDir, "data", "hotel.db");
  const MEDIA = path.join(workDir, "data", "media");
  fs.mkdirSync(path.dirname(DB_FILE), { recursive: true });
  fs.mkdirSync(MEDIA, { recursive: true });
  process.env.DATABASE_PATH = DB_FILE;
  process.env.MEDIA_DIR = MEDIA;
  await import("./requireScratchDb");
  console.log(`Папка проверки: ${workDir}`);

  const watched = ["data/hotel.db"].map((p) => path.resolve(p));
  const stamp = (p: string) => (fs.existsSync(p) ? `${fs.statSync(p).mtimeMs}:${fs.statSync(p).size}` : "нет");
  const before = watched.map(stamp);
  const tsconfigBefore = fs.readFileSync("tsconfig.json", "utf8");

  const ADMIN = { email: "leisure@example.com", password: randomBytes(12).toString("hex") };
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    DATABASE_PATH: DB_FILE,
    MEDIA_DIR: MEDIA,
    SESSION_SECRET: randomBytes(32).toString("base64"),
    ADMIN_EMAIL: ADMIN.email,
    ADMIN_PASSWORD: ADMIN.password,
    ADMIN_EMAIL_TO: ADMIN.email,
    MAIL_PREVIEW_DIR: path.join(workDir, "mail"),
    SMTP_HOST: "smtp.leisure.invalid",
    SMTP_USER: "leisure",
    SMTP_PASS: "leisure",
    BOOKING_MODE: "pending",
  };
  const init = spawnSync(TSX, ["scripts/ensure-admin.ts"], { encoding: "utf-8", env });
  if (init.status !== 0) throw new Error(`инициализация базы: код ${init.status}\n${init.stderr}`);

  let server: ChildProcess | undefined;
  try {
    const { db } = await import("@/lib/db");
    const { leisureConfig } = await import("@/config/things-to-do.config");
    const { leisureSeed } = await import("@/config/things-to-do.seed");
    const fields = await import("@/lib/leisureFields");
    const view = await import("@/lib/leisureView");
    const links = await import("@/lib/leisureLinks");
    const { ownGuideHref } = await import("@/lib/leisureGuide");
    const store = await import("@/lib/db/leisurePlaces");
    const hl = await import("@/lib/db/homeLeisure");
    const { handoffLeisureCatalog, LeisureHandoffRefusal } = await import("@/lib/db/leisureCatalogHandoff");
    const { getHomeLeisure, getHomeLeisureAdminState } = await import("@/lib/homeLeisure");
    const { getLeisureRecords } = await import("@/lib/leisure");
    const lifecycle = await import("@/lib/db/mediaLifecycle");
    const { MEDIA_REFERENCES } = await import("@/lib/db/mediaReferences");
    const { departmentContactUsedBy, DEPARTMENT_CONTACT_REFERENCES } = await import("@/lib/db/departmentContactReferences");
    type Seed = import("@/types/leisure").LeisureSeed;
    type Draft = import("@/lib/leisureFields").LeisureDraft;

    const one = <T,>(sql: string, ...args: unknown[]) => db.prepare(sql).get(...args) as T | undefined;
    const count = (table: string, where = "1=1") => (db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE ${where}`).get() as { n: number }).n;
    const LEISURE_TABLES = ["leisure_places", "leisure_place_categories", "leisure_place_facts", "leisure_place_media", "media_credits", "leisure_catalog", "home_leisure_block", "home_leisure_places"];
    const fingerprint = (conn: Database.Database, tables: string[] = LEISURE_TABLES) =>
      JSON.stringify(tables.map((t) => conn.prepare(`SELECT * FROM ${t} ORDER BY 1, 2`).all()));
    const snapshot = () => fingerprint(db);
    const records = () => getLeisureRecords();
    const byId = (id: string) => records().find((r) => r.id === id)!;
    const caught = (fn: () => unknown): unknown => {
      try {
        fn();
        return null;
      } catch (error) {
        return error;
      }
    };
    const ctx: import("@/lib/leisureView").LeisureViewContext = {
      hotelPoint: { lat: 42.9, lng: 47.5 },
      hotelContactHref: "/contacts",
      guideHref: null,
      resolveLink: () => null,
    };
    const SEED_IDS = leisureSeed.places.map((p) => p.id);
    const PUBLISHED_IDS = leisureSeed.places.filter((p) => p.published).map((p) => p.id);

    // ── 1. студийное содержимое ──
    console.log("\n1. Студийное содержимое:");
    const studio = (seed: Seed) => fields.validateLeisureStudio(leisureConfig, seed);
    check("настоящий набор и страница проходят проверку", studio(leisureSeed).length === 0, studio(leisureSeed).join("; "));
    check("12 новых объектов опубликованы, 6 прежних скрыты и после новых", PUBLISHED_IDS.length === 12 && SEED_IDS.length === 18 && leisureSeed.places.slice(12).every((p) => !p.published && p.origin === "legacy"));
    check("порядок первых двенадцати — как утверждён", JSON.stringify(SEED_IDS.slice(0, 3)) === JSON.stringify(["sulak-canyon", "matlas-plateau", "horse-riding"]) && SEED_IDS[11] === "mountain-hike", SEED_IDS.slice(0, 12).join());
    check("исходный выбор главной: каньон, лошади, костёр; прежний состав известен", JSON.stringify(leisureSeed.homeDefault) === JSON.stringify(["sulak-canyon", "horse-riding", "hotel-campfire"]) && JSON.stringify(leisureSeed.legacyHomeSelection) === JSON.stringify(["main-square", "city-park", "corner-cafe"]));
    const seedWith = (patch: Partial<Seed["places"][number]>, index = 0): Seed => ({ ...leisureSeed, places: leisureSeed.places.map((p, i) => (i === index ? { ...p, ...patch } : p)) });
    check("порча: недопустимый id, повтор id", studio(seedWith({ id: "Bad Id" })).length > 0 && studio(seedWith({ id: SEED_IDS[1]! })).length > 0);
    check("порча: пустой заголовок у опубликованного, фото без подписи, чужой адрес фото", studio(seedWith({ title: " " })).length > 0 && studio(seedWith({ photos: [{ src: "/images/leisure/x.jpg", alt: "" }] })).length > 0 && studio(seedWith({ photos: [{ src: "https://example.com/x.jpg", alt: "a" }] })).length > 0);
    check("порча: стороннее фото без авторства; неполное авторство", studio(seedWith({ photos: [{ src: "/images/leisure/x.jpg", alt: "a" }] })).some((r) => /авторства/.test(r)) && studio(seedWith({ photos: [{ src: "/images/leisure/x.jpg", alt: "a", credit: { author: "A", license: "", licenseUrl: "", sourceUrl: "", changes: "" } }] })).length > 0);
    check("порча: объект отеля с координатами и «маршрутом»; внешний в категории «В отеле»", studio(seedWith({ kind: "hotel", primaryCategory: "hotel", coordinates: { lat: 1, lng: 1 }, cta: "route" })).length > 0 && studio(seedWith({ primaryCategory: "hotel" })).length > 0);
    check("порча: homeDefault — скрытый, повтор, больше трёх; legacyHomeSelection — неизвестный", studio({ ...leisureSeed, homeDefault: ["main-square"] }).length > 0 && studio({ ...leisureSeed, homeDefault: ["sulak-canyon", "sulak-canyon"] }).length > 0 && studio({ ...leisureSeed, homeDefault: PUBLISHED_IDS.slice(0, 4) }).length > 0 && studio({ ...leisureSeed, legacyHomeSelection: ["net-takogo"] }).length > 0);
    check("порча: Hero без подписи и блок гида без авторства", fields.validateLeisureStudio({ ...leisureConfig, page: { ...leisureConfig.page, hero: { ...leisureConfig.page.hero, image: { src: "/images/leisure/hero-dagestan.jpg", alt: "" } } } }, leisureSeed).length > 0 && fields.validateLeisureStudio({ ...leisureConfig, guide: { ...leisureConfig.guide, image: { src: "/images/leisure/guide-compass-map.jpg", alt: "карта" } } }, leisureSeed).length > 0);
    check("id не выводятся из названий: уникальны и неизменны при замене названия", new Set(SEED_IDS).size === SEED_IDS.length && fields.isValidLeisureId("derbent") && !fields.isValidLeisureId("Дербент") && fields.isValidLeisureId("leisure_a1b2c3d4e5"));

    // ── 2. факты и правила черновика ──
    console.log("\n2. Факты и правила:");
    const f = fields.formatLeisureFact;
    const fact = (over: Partial<import("@/types/leisure").LeisureFactRecord>): import("@/types/leisure").LeisureFactRecord => ({ type: "travel", placement: "both", text: "", minutes: null, minutesMax: null, mode: null, approx: false, ...over });
    check("дорога: «около 1,5 ч на машине», «около 3–3,5 ч на машине»", f(fact({ minutes: 90, mode: "car", approx: true })) === "около 1,5 ч на машине" && f(fact({ minutes: 180, minutesMax: 210, mode: "car", approx: true })) === "около 3–3,5 ч на машине", f(fact({ minutes: 90, mode: "car", approx: true })));
    check("дорога: «7 мин пешком», «40 мин на машине», «1 ч 20 мин на транспорте»", f(fact({ minutes: 7, mode: "walk" })) === "7 мин пешком" && f(fact({ minutes: 40, mode: "car" })) === "40 мин на машине" && /^1 ч 20 мин/.test(f(fact({ minutes: 80, mode: "transit" }))), f(fact({ minutes: 80, mode: "transit" })));
    check("текстовый факт — текст без пробелов по краям", f(fact({ type: "duration", text: " 2–3 часа " })) === "2–3 часа");
    check("лимиты: карточка ≤ 2, окно ≤ 4, всего ≤ 6, объектов ≤ 60, фото ≤ 10, главная ≤ 3", fields.LEISURE_CARD_FACTS_MAX === 2 && fields.LEISURE_POPUP_FACTS_MAX === 4 && fields.LEISURE_FACTS_MAX === 6 && fields.LEISURE_PLACES_MAX === 60 && fields.LEISURE_PHOTOS_MAX === 10 && fields.HOME_LEISURE_MAX === 3);
    const goodDraft: Draft = { kind: "external", title: "Т", summary: "к", description: "п", note: "", primaryCategory: "nearby", extraCategories: [], coordinates: { lat: 42.9, lng: 47.5 }, cardLink: null, cta: "route", facts: [], photoCount: 1, published: true };
    check("полный объект: ошибок и недостающего нет", fields.leisureInvalid(goodDraft).length === 0 && fields.leisureMissing(goodDraft).length === 0, [...fields.leisureInvalid(goodDraft), ...fields.leisureMissing(goodDraft)].join("; "));
    check("для публикации нужны название, краткий и полный текст и главное фото", fields.leisureMissing({ ...goodDraft, title: "" }).length > 0 && fields.leisureMissing({ ...goodDraft, summary: "" }).length > 0 && fields.leisureMissing({ ...goodDraft, description: " " }).length > 0 && fields.leisureMissing({ ...goodDraft, photoCount: 0 }).length > 0);
    check("координаты вне границ — ошибка черновика; маршрут без координат мешает публикации", fields.leisureInvalid({ ...goodDraft, coordinates: { lat: 91, lng: 0 } }).length > 0 && fields.leisureInvalid({ ...goodDraft, coordinates: { lat: 0, lng: 181 } }).length > 0 && fields.leisureMissing({ ...goodDraft, coordinates: null }).length > 0);
    check("объект отеля: категория «В отеле», без координат и «маршрута»", fields.leisureMissing({ ...goodDraft, kind: "hotel", primaryCategory: "nearby" }).length > 0 && fields.leisureMissing({ ...goodDraft, kind: "hotel", primaryCategory: "hotel", coordinates: null, cta: "hotel" }).length === 0 && fields.leisureMissing({ ...goodDraft, kind: "hotel", primaryCategory: "hotel", coordinates: null, cta: "route" }).length > 0, "");
    check("факты: больше шести, два на карточке сверх лимита — ошибка", fields.leisureInvalid({ ...goodDraft, facts: Array.from({ length: 3 }, (_, i) => fact({ type: "format", placement: "card", text: `ф${i}` })) }).length > 0);
    check("безопасная ссылка: https принимается, http/javascript:/логин в ссылке — нет", fields.safeHttpsUrl("https://commons.wikimedia.org/x") !== null && ["http://a.ru", "javascript:alert(1)", "https://u:p@a.ru/", "//a.ru", "не ссылка"].every((u) => fields.safeHttpsUrl(u) === null));
    check("авторство: пусто — допустимо, частично — ошибка, полное — нет ошибок", fields.creditIsEmpty(null) && fields.creditProblems({ author: "A", license: "", licenseUrl: "", sourceUrl: "", changes: "" }).length > 0 && fields.creditProblems({ author: "A", license: "CC0", licenseUrl: "https://creativecommons.org/publicdomain/zero/1.0/", sourceUrl: "https://commons.wikimedia.org/wiki/File:A.jpg", changes: "" }).length === 0);

    // ── 3. представления ──
    console.log("\n3. Представления, фильтр, карта:");
    const rec = (over: Partial<Record_> & { id: string }): Record_ => ({
      kind: "external",
      origin: "owner",
      title: `Объект ${over.id}`,
      summary: "кратко",
      description: "полно",
      note: "",
      primaryCategory: "nearby",
      extraCategories: [],
      coordinates: { lat: 42.9, lng: 47.5 },
      cardLink: null,
      cta: "route",
      facts: [],
      photos: [{ mediaId: 1, path: "/images/square.png", alt: null, focal: null, credit: null }],
      published: true,
      sortOrder: 0,
      revision: 1,
      ...over,
    });
    const fixtures = [rec({ id: "a" }), rec({ id: "b", primaryCategory: "excursions", extraCategories: ["nearby"] }), rec({ id: "c", primaryCategory: "excursions" }), rec({ id: "h", kind: "hotel", primaryCategory: "hotel", coordinates: null, cta: "hotel" }), rec({ id: "x", published: false })];
    const vs = view.buildLeisureViews(fixtures, ctx);
    check("скрытые не попадают в сайт; остальные в порядке каталога", JSON.stringify(vs.map((v) => v.id)) === JSON.stringify(["a", "b", "c", "h"]));
    check("не опубликованный объект и опубликованный-неполный гостю не видны", !view.isVisibleToGuests(rec({ id: "n", published: false })) && !view.isVisibleToGuests(rec({ id: "n", description: "" })) && !view.isVisibleToGuests(rec({ id: "n", photos: [] })));
    check("категории: пустые скрыты, порядок фиксированный", JSON.stringify(view.visibleLeisureCategories(vs).map((c) => c.key)) === JSON.stringify(["nearby", "excursions", "hotel"]) && JSON.stringify(view.visibleLeisureCategories(view.buildLeisureViews([fixtures[0]!], ctx)).map((c) => c.key)) === JSON.stringify(["nearby"]));
    check("фильтр: «Все» — каждый один раз; объект с двумя категориями в обеих; подпись — основная", view.placesInCategory(vs, null).length === 4 && JSON.stringify(view.placesInCategory(vs, "nearby").map((v) => v.id)) === JSON.stringify(["a", "b"]) && vs[1]!.categoryLabel === fields.LEISURE_CATEGORY_LABELS.excursions);
    check("одна видимая категория — фильтра нет; две — есть", !view.showLeisureFilter([{ key: "nearby" }]) && view.showLeisureFilter(view.visibleLeisureCategories(vs)));
    const range = (n: number) => Array.from({ length: n }, (_, i) => i);
    check("раскрытие: 0/6 — без кнопки; 7 и 20 — первые шесть и кнопка; раскрытый — все", [0, 6].every((n) => !view.splitCatalog(range(n), false).canToggle && view.splitCatalog(range(n), false).shown.length === n) && view.splitCatalog(range(7), false).shown.length === 6 && view.splitCatalog(range(7), false).hiddenCount === 1 && view.splitCatalog(range(20), false).hiddenCount === 14 && view.splitCatalog(range(20), true).shown.length === 20 && view.splitCatalog(range(20), true).canToggle && !view.splitCatalog(range(6), true).canToggle);
    check("карта: объект отеля и объект без координат на карту не попадают", JSON.stringify(view.mappablePlaces(vs).map((v) => v.id)) === JSON.stringify(["a", "b", "c"]) && vs.find((v) => v.id === "h")!.coordinates === null);
    check("карта: непригодная точка (NaN, за пределами широты/долготы) не доходит до Leaflet, далёкое настоящее место — остаётся", view.mappablePlaces([{ ...vs[0]!, coordinates: { lat: Number.NaN, lng: 40 } }, { ...vs[0]!, id: "far", coordinates: { lat: 91, lng: 10 } }, { ...vs[0]!, id: "ok", coordinates: { lat: 42.05, lng: 48.27 } }]).map((v) => v.id).join() === "ok");
    check("карта: нет ключа (пусто, пробелы) или мест с координатами — секции нет", view.leisureMapEnabled("key", vs) && !view.leisureMapEnabled("", vs) && !view.leisureMapEnabled("  ", vs) && !view.leisureMapEnabled("key", view.buildLeisureViews([fixtures[3]!], ctx)));
    const twoFacts = view.buildLeisureViews([rec({ id: "f", facts: [fact({ minutes: 20, mode: "car" }), fact({ type: "format", placement: "card", text: "поездка на день" }), fact({ type: "season", placement: "card", text: "лето" }), fact({ type: "level", placement: "popup", text: "лёгкий" })] })], ctx)[0]!;
    check("карточка: не больше двух фактов; окно: факты с «окном» и «обоими»", twoFacts.cardFacts.length === 2 && twoFacts.facts.length === 2, `${twoFacts.cardFacts.length}/${twoFacts.facts.length}`);
    check("подпись фото: своя, иначе название объекта", view.buildLeisureViews([rec({ id: "p", photos: [{ mediaId: 1, path: "/a.jpg", alt: " ", focal: null, credit: null }, { mediaId: 2, path: "/b.jpg", alt: "Вид", focal: null, credit: null }] })], ctx)[0]!.photos.map((p) => p.alt).join("|") === "Объект p|Вид");

    // ── 4. кнопки ──
    console.log("\n4. Кнопки окна подробностей:");
    const base = { kind: "external" as const, coordinates: { lat: 42.95, lng: 47.5 }, facts: [fact({ minutes: 9, mode: "walk" })] };
    const route = links.resolveCta({ ...base, cta: "route" }, { hotelPoint: ctx.hotelPoint, hotelContactHref: "/contacts", guideHref: null });
    check("маршрут: Яндекс Карты от точки отеля, пешком — rtt=pd", route?.href === "https://yandex.ru/maps/?rtext=42.9,47.5~42.95,47.5&rtt=pd" && route.external && route.label === "Построить маршрут", route?.href);
    check("маршрут без точки отеля — только конечная; на машине — rtt=auto", links.routeUrl({ lat: 1, lng: 2 }, null, "car") === "https://yandex.ru/maps/?rtext=~1,2&rtt=auto");
    check("маршрут без координат или у объекта отеля — кнопки нет", links.resolveCta({ ...base, coordinates: null, cta: "route" }, ctx) === null && links.resolveCta({ ...base, kind: "hotel", cta: "route" }, ctx) === null);
    check("«Узнать подробности» → контакты отеля; нет цели — кнопки нет", links.resolveCta({ ...base, kind: "hotel", coordinates: null, cta: "hotel" }, ctx)?.href === "/contacts" && links.resolveCta({ ...base, cta: "hotel" }, { ...ctx, hotelContactHref: null }) === null);
    const guideOwn = links.resolveCta({ ...base, cta: "guide" }, { ...ctx, guideHref: "tel:+78720000000" });
    const guideFallback = links.resolveCta({ ...base, cta: "guide" }, ctx);
    check("гид: свой канал — «Связаться с гидом»; иначе «Уточнить экскурсию» → отель; ничего нет — кнопки нет", guideOwn?.label === "Связаться с гидом" && guideOwn.href === "tel:+78720000000" && guideFallback?.label === "Уточнить экскурсию" && guideFallback.href === "/contacts" && links.resolveCta({ ...base, cta: "guide" }, { ...ctx, hotelContactHref: null }) === null);
    check("«Без кнопки» — кнопки нет", links.resolveCta({ ...base, cta: "none" }, ctx) === null);
    {
      // Блок гида — одна карточка без окна: каналы только из общих контактов, отсутствующий канал не выводится, телефон отеля не называется личным
      const { guideContacts } = await import("@/lib/leisureGuide");
      type Pick2 = Parameters<typeof guideContacts>[0];
      const tg = { key: "telegram" as const, label: "Telegram", href: "https://t.me/hotel" };
      const full = guideContacts({ phone: { value: "+7 900", href: "tel:+7900", source: "hotel" }, messengers: [tg] } as Pick2);
      const none = guideContacts({ phone: null, messengers: [] } as Pick2);
      check("блок гида: телефон отеля сохраняет source=hotel (не личный контакт гида), мессенджеры — общие каналы отеля", full.phone?.source === "hotel" && full.phone.href === "tel:+7900" && full.messengers.length === 1);
      check("блок гида: нет каналов — пустой результат (панели действий не будет)", none.phone === null && none.messengers.length === 0);
      check("блок гида: без окна подробностей — в конфиге нет details/ctaLabel, три факта, подписи действий заданы", !("details" in leisureConfig.guide) && !("ctaLabel" in leisureConfig.guide) && leisureConfig.guide.facts.length === 3 && leisureConfig.guide.contact.callLabel === "Позвонить");
    }
    type Channels = Parameters<typeof ownGuideHref>[0];
    const ch = (over: Record<string, unknown>) => over as unknown as Channels;
    check("собственный канал гида: подразделение не назначено или не найдено — null", ownGuideHref(ch({ lookup: "not_assigned", phone: null, email: null })) === null && ownGuideHref(ch({ lookup: "missing", phone: { source: "department", href: "tel:1" }, email: null })) === null);
    check("найдено + свой телефон или почта подразделения — ссылка", ownGuideHref(ch({ lookup: "found", phone: { source: "department", href: "tel:+7872" }, email: null })) === "tel:+7872" && ownGuideHref(ch({ lookup: "found", phone: null, email: { source: "department", href: "mailto:g@example.com" } })) === "mailto:g@example.com");
    check("основной телефон отеля и мессенджеры гидом не считаются", ownGuideHref(ch({ lookup: "found", phone: { source: "hotel", href: "tel:+7999" }, email: { source: "hotel", href: "mailto:h@example.com" } })) === null);
    check("студийная привязка пока не назначена (null) — «Связаться с гидом» не показывается", leisureConfig.guideDepartmentId === null);

    // ── 5. база: набор, запись, версии ──
    console.log("\n5. База: каталог, запись, версии:");
    check("набор перенесён: 18 объектов, 12 опубликованных, метка перехода есть", count("leisure_places") === 18 && count("leisure_places", "is_published = 1") === 12 && one("SELECT 1 FROM legacy_handoff WHERE key = 'leisure_catalog'") !== undefined && one("SELECT 1 FROM legacy_handoff WHERE key = 'home_leisure'") !== undefined);
    check("порядок каталога — порядок набора; версия объектов 1, каталога 0", JSON.stringify(records().map((r) => r.id)) === JSON.stringify(SEED_IDS) && records().every((r) => r.revision === 1) && store.readCatalogVersion(db) === "0");
    check("выбор главной по умолчанию, версия 0", JSON.stringify(hl.readHomeLeisureRaw().placeIds) === JSON.stringify(leisureSeed.homeDefault) && hl.readHomeLeisureRaw().version === "0");
    check("сайт видит двенадцать, прежние шесть скрыты", view.buildLeisureViews(records(), ctx).length === 12 && records().filter((r) => r.origin === "legacy").length === 6 && records().filter((r) => r.origin === "legacy").every((r) => !r.published));
    check("главная показывает выбранные три в порядке выбора", JSON.stringify(getHomeLeisure().map((p) => p.id)) === JSON.stringify(leisureSeed.homeDefault));
    check("авторство перенесено: у каждого стороннего фото есть строка автора", records().flatMap((r) => r.photos).filter((p) => p.path.startsWith(fields.THIRD_PARTY_PHOTOS)).every((p) => p.credit !== null && p.credit.author !== "" && p.credit.license !== ""));
    check("точки в пределах границ; «Построить маршрут» только у объектов с точкой; у объектов отеля точек нет", records().filter((r) => r.coordinates).every((r) => fields.validCoordinates(r.coordinates!)) && records().filter((r) => r.cta === "route").every((r) => r.coordinates !== null && r.kind === "external") && records().filter((r) => r.kind === "hotel").every((r) => r.coordinates === null));
    check("«Рядом с отелем»: новые внешние места не в категории «В отеле»", records().filter((r) => r.kind === "external").every((r) => r.primaryCategory !== "hotel"));

    const target = "sulak-canyon";
    const r1 = byId(target);
    const upd = (id: string, patch: Patch, rev: number) => store.updatePlace(db, id, patch, rev);
    const noop = upd(target, patchOf(r1), r1.revision);
    check("запись без изменений: версия растёт на единицу, содержимое то же", noop.ok && noop.revision === 2 && byId(target).title === r1.title && byId(target).photos.length === r1.photos.length);
    const stale = upd(target, patchOf(r1), r1.revision);
    check("устаревшая вкладка — stale, ничего не записано", !stale.ok && stale.error === "stale" && byId(target).revision === 2);
    // A → B → A: состав возвращён, версия — нет
    const tabRevision = byId(target).revision;
    const original = byId(target).summary;
    check("A → B: изменили текст", upd(target, { ...patchOf(byId(target)), summary: "Другой краткий текст" }, tabRevision).ok);
    check("B → A: вернули текст", upd(target, { ...patchOf(byId(target)), summary: original }, tabRevision + 1).ok && byId(target).summary === original && byId(target).revision === tabRevision + 2);
    const aba = upd(target, { ...patchOf(byId(target)), summary: "Из старой вкладки" }, tabRevision);
    check("после A → B → A старая вкладка всё равно stale, текст не затёрт", !aba.ok && aba.error === "stale" && byId(target).summary === original);

    const hiddenDraftId = (() => {
      const created = store.createPlace(db, { title: "Новая идея", kind: "external", primaryCategory: "active" }, store.readCatalogVersion(db), () => `leisure_${randomBytes(5).toString("hex")}`);
      if (!created.ok) throw new Error(`фикстура: ${JSON.stringify(created)}`);
      return created.id;
    })();
    const draft = byId(hiddenDraftId);
    check("создание: скрытый черновик в конце каталога, происхождение «owner», id непрозрачный", !draft.published && draft.origin === "owner" && /^leisure_[0-9a-f]{10}$/.test(draft.id) && draft.sortOrder === Math.max(...records().map((r) => r.sortOrder)) && records().at(-1)!.id === draft.id && draft.revision === 1 && store.readCatalogVersion(db) === "1");
    const staleCreate = store.createPlace(db, { title: "Ещё", kind: "external", primaryCategory: "active" }, "0", () => "leisure_aaaaaaaaaa");
    check("создание из устаревшей вкладки каталога — stale", !staleCreate.ok && staleCreate.error === "stale");
    const emptyTitle = store.createPlace(db, { title: "  ", kind: "external", primaryCategory: "active" }, store.readCatalogVersion(db), () => "leisure_bbbbbbbbbb");
    check("создание: пустое название — invalid, ничего не создано", !emptyTitle.ok && emptyTitle.error === "invalid" && count("leisure_places") === 19);

    // публикация неполного объекта
    const s1 = snapshot();
    const publishEmpty = upd(draft.id, { ...patchOf(draft), published: true }, draft.revision);
    check("публикация неполного: incomplete с перечнем недостающего, ничего не записано", !publishEmpty.ok && publishEmpty.error === "incomplete" && publishEmpty.missing.length >= 3 && snapshot() === s1);
    const savedHidden = upd(draft.id, { ...patchOf(draft), summary: "Кратко", published: false }, draft.revision);
    check("неполный скрытый черновик сохраняется (текст не теряется)", savedHidden.ok && byId(draft.id).summary === "Кратко" && !byId(draft.id).published);
    // опубликованный объект не прячется при неудачной записи
    const published = byId("horse-riding");
    const s2 = snapshot();
    const breakPublished = upd(published.id, { ...patchOf(published), description: "", published: true }, published.revision);
    check("опубликованный объект + пустой полный текст → incomplete; объект остался опубликованным и прежним", !breakPublished.ok && breakPublished.error === "incomplete" && byId(published.id).published && byId(published.id).description === published.description && snapshot() === s2);
    const invalidCoords = upd(published.id, { ...patchOf(published), coordinates: { lat: 100, lng: 0 } }, published.revision);
    check("недопустимые координаты → invalid, ничего не записано", !invalidCoords.ok && invalidCoords.error === "invalid" && snapshot() === s2);
    const partialCredit = upd(published.id, { ...patchOf(published), credits: [{ mediaId: published.photos[0]!.mediaId, credit: { author: "Только автор", license: "", licenseUrl: "", sourceUrl: "", changes: "" } }] }, published.revision);
    check("неполное авторство → invalid, ничего не записано", !partialCredit.ok && partialCredit.error === "invalid" && snapshot() === s2);
    const badLink1 = upd(published.id, { ...patchOf(published), cardLink: { kind: "section", key: "nope" as never } }, published.revision);
    const badLink2 = upd(published.id, { ...patchOf(published), cardLink: { kind: "service", id: "net-takoy-uslugi" } }, published.revision);
    check("связанная страница: неизвестный раздел или услуга — link_invalid, ничего не записано", !badLink1.ok && badLink1.error === "link_invalid" && !badLink2.ok && badLink2.error === "link_invalid" && snapshot() === s2);
    const goodLink = upd(published.id, { ...patchOf(published), cardLink: { kind: "section", key: "restaurant" } }, published.revision);
    check("связанная страница: разрешённый раздел сохраняется", goodLink.ok && JSON.stringify(byId(published.id).cardLink) === JSON.stringify({ kind: "section", key: "restaurant" }));
    const hotelBefore = snapshot();
    const hotelRec = byId("hotel-campfire");
    const hotelBad = upd(hotelRec.id, { ...patchOf(hotelRec), coordinates: { lat: 42.9, lng: 47.5 }, cta: "route" }, hotelRec.revision);
    check("объект отеля с координатами и «маршрутом» не сохраняется, ничего не записано", !hotelBad.ok && snapshot() === hotelBefore, JSON.stringify(hotelBad));

    // ── медиа ──
    console.log("\n   Медиа:");
    const reg = MEDIA_REFERENCES.find((r) => r.key === "leisure_place");
    check("реестр медиа знает место показа leisure_place", reg?.table === "leisure_place_media" && reg.column === "media_id");
    const seedMedia = byId(target).photos[0]!;
    check("фото каталога считается используемым", lifecycle.isMediaReferenced(db, seedMedia.mediaId));
    const up = (name: string) => lifecycle.registerUploadedMedia(db, `leisure-check/${name}.jpg`, { placeFile: () => {
      fs.mkdirSync(path.join(MEDIA, "leisure-check"), { recursive: true });
      fs.writeFileSync(path.join(MEDIA, "leisure-check", `${name}.jpg`), "x");
    } });
    const u1 = up("one");
    const u2 = up("two");
    check("загрузка без места показа не используется (но файл и строка на месте)", !lifecycle.isMediaReferenced(db, u1.id) && fs.existsSync(path.join(MEDIA, "leisure-check", "one.jpg")));
    const dupMedia = upd(published.id, { ...patchOf(byId(published.id)), photos: [{ mediaId: u1.id, alt: null }, { mediaId: u1.id, alt: null }] }, byId(published.id).revision);
    const missingMedia = upd(published.id, { ...patchOf(byId(published.id)), photos: [{ mediaId: 987654, alt: null }] }, byId(published.id).revision);
    check("фото: повтор — media_duplicate, нет файла — media_missing", !dupMedia.ok && dupMedia.error === "media_duplicate" && !missingMedia.ok && missingMedia.error === "media_missing");
    check("после отказов загруженный файл не привязан и не потерян", !lifecycle.isMediaReferenced(db, u1.id) && count("media", `id = ${u1.id}`) === 1 && fs.existsSync(path.join(MEDIA, "leisure-check", "one.jpg")));
    const creditU1 = { author: "Автор Загрузки", license: "CC BY 4.0", licenseUrl: "https://creativecommons.org/licenses/by/4.0/", sourceUrl: "https://example.com/source", changes: "обрезано" };
    const withUpload = upd(published.id, { ...patchOf(byId(published.id)), photos: [...byId(published.id).photos.map((p) => ({ mediaId: p.mediaId, alt: p.alt })), { mediaId: u1.id, alt: "Подпись загруженного" }], credits: [{ mediaId: u1.id, credit: creditU1 }] }, byId(published.id).revision);
    const afterUpload = byId(published.id);
    check("загруженное фото привязано: подпись у места показа, авторство — у файла", withUpload.ok && afterUpload.photos.at(-1)!.mediaId === u1.id && afterUpload.photos.at(-1)!.alt === "Подпись загруженного" && afterUpload.photos.at(-1)!.credit?.author === "Автор Загрузки" && lifecycle.isMediaReferenced(db, u1.id));
    check("первое фото остаётся главным, порядок фото сохраняется", afterUpload.photos[0]!.mediaId === published.photos[0]!.mediaId);
    lifecycle.markUnusedUploads(db);
    check("используемое фото очистка не помечает; неиспользуемое (two) помечает", one<{ orphaned_at: string | null }>("SELECT orphaned_at FROM media WHERE id = ?", u1.id)!.orphaned_at === null && one<{ orphaned_at: string | null }>("SELECT orphaned_at FROM media WHERE id = ?", u2.id)!.orphaned_at !== null);
    const trashed = lifecycle.trashUnusedUploads(db, { graceSeconds: 0 });
    check("в корзину уходит только неиспользуемое", trashed.includes(u2.id) && !trashed.includes(u1.id));
    const useTrashed = upd(published.id, { ...patchOf(byId(published.id)), photos: [...byId(published.id).photos.map((p) => ({ mediaId: p.mediaId, alt: p.alt })), { mediaId: u2.id, alt: null }] }, byId(published.id).revision);
    check("фото из корзины — media_trashed, ничего не записано", !useTrashed.ok && useTrashed.error === "media_trashed");
    const rawTrashed = caught(() => db.prepare("INSERT INTO leisure_place_media (place_id, media_id, position) VALUES (?, ?, 20)").run(published.id, u2.id));
    check("защитный триггер базы не даёт привязать фото из корзины в обход записи", rawTrashed !== null);
    // авторство файла из корзины убирается вместе со строкой
    db.prepare("INSERT INTO media_credits (media_id, author, license) VALUES (?, 'A', 'CC0')").run(u2.id);
    const removed = lifecycle.deleteTrashedMedia(db, u2.id, (p) => fs.rmSync(path.join(MEDIA, p), { force: true }));
    check("физическое удаление: строка и файл убраны, авторство убрано триггером", removed === "deleted" && count("media", `id = ${u2.id}`) === 0 && count("media_credits", `media_id = ${u2.id}`) === 0 && !fs.existsSync(path.join(MEDIA, "leisure-check", "two.jpg")));
    const removeFromObject = upd(published.id, { ...patchOf(byId(published.id)), photos: byId(published.id).photos.slice(0, -1).map((p) => ({ mediaId: p.mediaId, alt: p.alt })), credits: [] }, byId(published.id).revision);
    check("убрали фото из объекта: файл и авторство остались (удалит только очистка)", removeFromObject.ok && count("media", `id = ${u1.id}`) === 1 && count("media_credits", `media_id = ${u1.id}`) === 1 && !lifecycle.isMediaReferenced(db, u1.id) && fs.existsSync(path.join(MEDIA, "leisure-check", "one.jpg")));
    const rawDeleteReferenced = caught(() => db.prepare("DELETE FROM media WHERE id = ?").run(seedMedia.mediaId));
    check("строку media, которой пользуется объект, удалить нельзя (внешний ключ)", rawDeleteReferenced !== null && count("media", `id = ${seedMedia.mediaId}`) === 1);

    // ── удаление, порядок, главная ──
    console.log("\n   Удаление, порядок, выбор главной:");
    const home = () => hl.readHomeLeisureRaw();
    const homeSave = (ids: string[], expected = home().version) => hl.saveHomeLeisure(ids, expected);
    const hs = () => JSON.stringify([db.prepare("SELECT * FROM home_leisure_block").all(), db.prepare("SELECT * FROM home_leisure_places ORDER BY sort_order").all()]);
    const homeIds = () => getHomeLeisure().map((p) => p.id);
    const homeSelection = [...leisureSeed.homeDefault];
    check("0 мест — допустимо (блок скрыт)", homeSave([]).ok && homeIds().length === 0);
    check("1, 2, 3 места в порядке владельца", homeSave([homeSelection[2]!]).ok && homeSave([homeSelection[1]!, homeSelection[0]!]).ok && JSON.stringify(homeIds()) === JSON.stringify([homeSelection[1], homeSelection[0]]) && homeSave([homeSelection[2]!, homeSelection[0]!, homeSelection[1]!]).ok && JSON.stringify(homeIds()) === JSON.stringify([homeSelection[2], homeSelection[0], homeSelection[1]]));
    const hKeep = hs();
    const four = homeSave([...homeSelection, "derbent"]);
    const dup = homeSave([homeSelection[0]!, homeSelection[0]!]);
    const unknown = homeSave([homeSelection[0]!, "net-takogo"]);
    const unavailable = homeSave([homeSelection[0]!, draft.id]);
    check("четыре — too_many, дубль — duplicate, неизвестный — not_found, скрытый новый — unavailable; ничего не записано", !four.ok && four.error === "too_many" && !dup.ok && dup.error === "duplicate" && !unknown.ok && unknown.error === "not_found" && !unavailable.ok && unavailable.error === "unavailable" && hs() === hKeep);
    const tabV = home().version;
    homeSave([homeSelection[0]!], tabV);
    homeSave(homeSelection, String(Number(tabV) + 1));
    const abaHome = homeSave([homeSelection[1]!], tabV);
    check("A → B → A: старая вкладка выбора — stale, при том же составе", !abaHome.ok && abaHome.error === "stale" && JSON.stringify(home().placeIds) === JSON.stringify(homeSelection));
    check("версия выбора растёт монотонно", Number(home().version) === Number(tabV) + 2);
    check("уже выбранный скрытый объект остаётся на своём месте и возвращается вместе с публикацией", (() => {
      const hidden = byId("hotel-campfire");
      upd(hidden.id, { ...patchOf(hidden), published: false }, hidden.revision);
      const stays = JSON.stringify(home().placeIds) === JSON.stringify(homeSelection);
      const guestsSee = !homeIds().includes("hotel-campfire") && getHomeLeisureAdminState().selectedIds.includes("hotel-campfire");
      const hint = getHomeLeisureAdminState().candidates.find((c) => c.id === "hotel-campfire")!;
      const reSave = homeSave([...homeSelection]);
      upd(hidden.id, { ...patchOf(byId(hidden.id)), published: true }, byId(hidden.id).revision);
      return stays && guestsSee && !hint.visible && hint.hiddenReason !== "" && reSave.ok && homeIds().includes("hotel-campfire");
    })());

    // удаление
    const toDelete = byId("horse-riding");
    const staleDelete = store.deletePlace(db, "horse-riding", toDelete.revision - 1 || 99);
    check("удаление из устаревшей вкладки — stale; неизвестного — not_found", !staleDelete.ok && staleDelete.error === "stale" && !store.deletePlace(db, "net-takogo", 1).ok);
    const homeBefore = home();
    const catalogBefore = store.readCatalogVersion(db);
    const del = store.deletePlace(db, "horse-riding", toDelete.revision);
    check("удаление выбранного объекта: из выбора убран, остальные сохранили порядок, версия выбора и каталога выросли", del.ok && del.removedFromHome && JSON.stringify(home().placeIds) === JSON.stringify(homeBefore.placeIds.filter((id) => id !== "horse-riding")) && Number(home().version) === Number(homeBefore.version) + 1 && Number(store.readCatalogVersion(db)) === Number(catalogBefore) + 1);
    check("порядок выбора после удаления — 0..N−1 без пропусков", (db.prepare("SELECT sort_order FROM home_leisure_places ORDER BY sort_order").all() as { sort_order: number }[]).every((row, i) => row.sort_order === i));
    check("дочерние строки объекта удалены, файлы фото остались в media", count("leisure_place_media", "place_id = 'horse-riding'") === 0 && count("leisure_place_facts", "place_id = 'horse-riding'") === 0 && count("leisure_place_categories", "place_id = 'horse-riding'") === 0 && count("media", `id = ${toDelete.photos[0]!.mediaId}`) === 1);
    const ids = records().map((r) => r.id);
    const reversed = [...ids].reverse();
    const reorderStale = store.reorderPlaces(db, reversed, "0");
    const reorderMiss = store.reorderPlaces(db, reversed.slice(1), store.readCatalogVersion(db));
    const reorderDup = store.reorderPlaces(db, [...reversed.slice(1), reversed[1]!], store.readCatalogVersion(db));
    check("порядок: устаревший каталог — stale, неполный список и дубль — order_mismatch", !reorderStale.ok && reorderStale.error === "stale" && !reorderMiss.ok && reorderMiss.error === "order_mismatch" && !reorderDup.ok && reorderDup.error === "order_mismatch");
    const reorderOk = store.reorderPlaces(db, reversed, store.readCatalogVersion(db));
    check("порядок: полный список записан, sort_order 0..N−1, версия каталога выросла", reorderOk.ok && JSON.stringify(records().map((r) => r.id)) === JSON.stringify(reversed) && records().every((r, i) => r.sortOrder === i));
    store.reorderPlaces(db, ids, store.readCatalogVersion(db));

    // лимит 60 — на копии
    {
      const fileLimit = path.join(workDir, "limit.db");
      db.pragma("wal_checkpoint(TRUNCATE)");
      fs.copyFileSync(DB_FILE, fileLimit);
      const conn = new Database(fileLimit);
      conn.pragma("foreign_keys = ON");
      let made = 0;
      let last: unknown = null;
      for (let i = 0; i < 80; i++) {
        const res = store.createPlace(conn, { title: `Лимит ${i}`, kind: "external", primaryCategory: "nearby" }, store.readCatalogVersion(conn), () => `leisure_${randomBytes(5).toString("hex")}`);
        if (!res.ok) {
          last = res;
          break;
        }
        made++;
      }
      const total = (conn.prepare("SELECT COUNT(*) AS n FROM leisure_places").get() as { n: number }).n;
      conn.close();
      check("не больше 60 объектов: следующий — too_many_places", total === fields.LEISURE_PLACES_MAX && (last as { error?: string } | null)?.error === "too_many_places", `${total}/${made}`);
    }

    // гонка двух процессов
    {
      const startAt = Date.now() + 2500;
      const fresh = home();
      const [a, b] = await Promise.all([
        runChild([`--child-race=home@${startAt}@${homeSelection[0]}`], env),
        runChild([`--child-race=home@${startAt}@${homeSelection[2]}`], env),
      ]);
      const outs = [a, b].map((x) => {
        try {
          return JSON.parse(x.out) as { ok: boolean; error?: string };
        } catch {
          return { ok: false, error: `${x.code}: ${x.err.slice(-300)}` };
        }
      });
      check("выбор главной, два процесса с одной версии: ровно один записал, второй получил stale", outs.filter((o) => o.ok).length === 1 && outs.filter((o) => !o.ok && o.error === "stale").length === 1, JSON.stringify(outs));
      check("версия выросла на единицу, состав — одного из двух", Number(home().version) === Number(fresh.version) + 1 && home().placeIds.length === 1);
      homeSave(homeSelection.filter((id) => id !== "horse-riding"));

      const rec1 = byId("sulak-canyon");
      const at = Date.now() + 2500;
      const [c, d] = await Promise.all([
        runChild([`--child-race=place@${at}@sulak-canyon@${rec1.revision}@Первый`], env),
        runChild([`--child-race=place@${at}@sulak-canyon@${rec1.revision}@Второй`], env),
      ]);
      const outs2 = [c, d].map((x) => {
        try {
          return JSON.parse(x.out) as { ok: boolean; error?: string };
        } catch {
          return { ok: false, error: `${x.code}: ${x.err.slice(-300)}` };
        }
      });
      check("запись объекта, два процесса с одной версии: ровно один записал, версия +1", outs2.filter((o) => o.ok).length === 1 && outs2.filter((o) => !o.ok && o.error === "stale").length === 1 && byId("sulak-canyon").revision === rec1.revision + 1 && ["Первый", "Второй"].includes(byId("sulak-canyon").title), JSON.stringify(outs2));
    }

    // ── 6. переход ──
    console.log("\n6. Переход:");
    db.pragma("wal_checkpoint(TRUNCATE)");
    const copyDb = (name: string): string => {
      const file = path.join(workDir, `${name}.db`);
      fs.copyFileSync(DB_FILE, file);
      return file;
    };
    const withRaw = <T,>(file: string, fn: (conn: Database.Database) => T): T => {
      const conn = new Database(file);
      conn.pragma("foreign_keys = ON");
      try {
        return fn(conn);
      } finally {
        conn.close();
      }
    };
    const wipeCatalog = (conn: Database.Database) => {
      for (const t of ["leisure_place_media", "leisure_place_facts", "leisure_place_categories", "leisure_places", "leisure_catalog", "media_credits"]) conn.prepare(`DELETE FROM ${t}`).run();
      conn.prepare("DELETE FROM legacy_handoff WHERE key = 'leisure_catalog'").run();
    };
    const setHome = (conn: Database.Database, ids: string[], revision: number | null, mark: boolean) => {
      conn.prepare("DELETE FROM home_leisure_places").run();
      conn.prepare("DELETE FROM home_leisure_block").run();
      if (revision !== null) conn.prepare("INSERT INTO home_leisure_block (id, revision) VALUES (1, ?)").run(revision);
      ids.forEach((id, i) => conn.prepare("INSERT INTO home_leisure_places (place_id, sort_order) VALUES (?, ?)").run(id, i));
      conn.prepare("DELETE FROM legacy_handoff WHERE key = 'home_leisure'").run();
      if (mark) conn.prepare("INSERT INTO legacy_handoff (key, value) VALUES ('home_leisure', '{}')").run();
    };
    const homeOf = (conn: Database.Database) => ({
      ids: (conn.prepare("SELECT place_id FROM home_leisure_places ORDER BY sort_order").all() as { place_id: string }[]).map((r) => r.place_id),
      revision: (conn.prepare("SELECT revision FROM home_leisure_block WHERE id = 1").get() as { revision: number } | undefined)?.revision ?? null,
    });
    const marksOf = (conn: Database.Database, key: string) => (conn.prepare("SELECT COUNT(*) n FROM legacy_handoff WHERE key = ?").get(key) as { n: number }).n;
    const marks = (conn: Database.Database) => (conn.prepare("SELECT key FROM legacy_handoff WHERE key IN ('leisure_catalog', 'home_leisure') ORDER BY key").all() as { key: string }[]).map((r) => r.key).join(",");
    const full = (conn: Database.Database) => fingerprint(conn, [...LEISURE_TABLES, "media", "legacy_handoff"]);
    const LEGACY = leisureSeed.legacyHomeSelection;
    const DEFAULT = leisureSeed.homeDefault;

    const f1 = copyDb("fresh");
    withRaw(f1, (conn) => {
      wipeCatalog(conn);
      setHome(conn, [], null, false);
      const outcome = handoffLeisureCatalog(conn);
      check("новая база: «imported», выбор по умолчанию, версия 0, метки обе", outcome === "imported" && JSON.stringify(homeOf(conn).ids) === JSON.stringify(DEFAULT) && homeOf(conn).revision === 0 && marks(conn) === "home_leisure,leisure_catalog");
      check("каталог: 18 объектов, версия каталога 0, авторство и фото на месте", (conn.prepare("SELECT COUNT(*) n FROM leisure_places").get() as { n: number }).n === 18 && (conn.prepare("SELECT revision FROM leisure_catalog WHERE id = 1").get() as { revision: number }).revision === 0 && (conn.prepare("SELECT COUNT(*) n FROM media_credits").get() as { n: number }).n > 10 && (conn.prepare("SELECT COUNT(*) n FROM leisure_place_media").get() as { n: number }).n >= 18);
      const snap = full(conn);
      check("повторный переход — null и ничего не пишет", handoffLeisureCatalog(conn) === null && full(conn) === snap);
      check("метка есть — набор не читается вовсе (даже испорченный)", handoffLeisureCatalog(conn, { ...leisureSeed, places: [] , homeDefault: ["x"] }) === null && full(conn) === snap);
      const victim = "mountain-hike";
      const rev = (conn.prepare("SELECT revision FROM leisure_places WHERE id = ?").get(victim) as { revision: number }).revision;
      store.deletePlace(conn, victim, rev);
      handoffLeisureCatalog(conn);
      check("удалённое владельцем не возвращается переходом", (conn.prepare("SELECT COUNT(*) n FROM leisure_places WHERE id = ?").get(victim) as { n: number }).n === 0);
    });

    const f2 = copyDb("replaced");
    withRaw(f2, (conn) => {
      wipeCatalog(conn);
      setHome(conn, LEGACY, 0, true);
      const outcome = handoffLeisureCatalog(conn);
      check("версия 0 + точный старый состав и порядок → «replaced», новый выбор, версия 1", outcome === "replaced" && JSON.stringify(homeOf(conn).ids) === JSON.stringify(DEFAULT) && homeOf(conn).revision === 1 && marks(conn) === "home_leisure,leisure_catalog");
    });
    for (const [name, ids, revision] of [
      ["версия > 0 при старом составе", LEGACY, 3],
      ["тот же состав в другом порядке", [LEGACY[1]!, LEGACY[0]!, LEGACY[2]!], 0],
      ["другой состав", [LEGACY[0]!], 0],
      ["пустой выбор владельца", [] as string[], 4],
    ] as const) {
      const file = copyDb(`kept-${name.length}`);
      withRaw(file, (conn) => {
        wipeCatalog(conn);
        setHome(conn, [...ids], revision, true);
        const outcome = handoffLeisureCatalog(conn);
        check(`выбор владельца не трогается: ${name}`, outcome === "kept" && JSON.stringify(homeOf(conn).ids) === JSON.stringify(ids) && homeOf(conn).revision === revision && marks(conn) === "home_leisure,leisure_catalog");
      });
    }

    const f3 = copyDb("divergence");
    withRaw(f3, (conn) => {
      wipeCatalog(conn);
      setHome(conn, [LEGACY[2]!, "main-square"], 2, false);
      const snap = full(conn);
      const error = caught(() => handoffLeisureCatalog(conn));
      check("нет метки выбора, а выбор расходится со старым — отказ с причиной, ничего не записано", error instanceof LeisureHandoffRefusal && full(conn) === snap && marks(conn) === "", String(error));
    });
    const f4 = copyDb("catalog-no-mark");
    withRaw(f4, (conn) => {
      conn.prepare("DELETE FROM legacy_handoff WHERE key = 'leisure_catalog'").run();
      const snap = full(conn);
      const error = caught(() => handoffLeisureCatalog(conn));
      check("каталог есть, метки нет — отказ без записи (не перезаписывать и не считать переходом)", error instanceof LeisureHandoffRefusal && full(conn) === snap);
    });
    const f5 = copyDb("bad-studio");
    withRaw(f5, (conn) => {
      wipeCatalog(conn);
      setHome(conn, [], null, false);
      const mediaCount = (conn.prepare("SELECT COUNT(*) n FROM media").get() as { n: number }).n;
      const snap = full(conn);
      const bad = { ...leisureSeed, places: leisureSeed.places.map((p, i) => (i === 0 ? { ...p, id: "Bad Id" } : p)) };
      const error = caught(() => handoffLeisureCatalog(conn, bad));
      check("ошибка студийного набора — отказ: ни объектов, ни медиа, ни меток", error instanceof LeisureHandoffRefusal && full(conn) === snap && (conn.prepare("SELECT COUNT(*) n FROM media").get() as { n: number }).n === mediaCount && marks(conn) === "");
      const mid = { ...leisureSeed, places: leisureSeed.places.map((p, i) => (i === 7 ? { ...p, photos: [] as typeof p.photos } : p)) };
      check("ошибка в середине набора — тоже отказ без частичной записи", caught(() => handoffLeisureCatalog(conn, mid)) instanceof LeisureHandoffRefusal && full(conn) === snap);
    });

    // восемь открытий разом (настоящим кодом сайта), новая база
    const f6 = copyDb("eight");
    withRaw(f6, (conn) => {
      wipeCatalog(conn);
      setHome(conn, [], null, false);
    });
    const runs = await Promise.all(range(8).map(() => runChild(["--child-open"], { ...env, DATABASE_PATH: f6 })));
    check("восемь открытий разом: все успешны", runs.every((r) => r.code === 0 && /"ok":true/.test(r.out)), runs.map((r) => `${r.code} ${r.err.slice(-200)}`).join(" | "));
    withRaw(f6, (conn) => {
      check("и дают один переход: 18 объектов, одна метка каждого вида, выбор по умолчанию", (conn.prepare("SELECT COUNT(*) n FROM leisure_places").get() as { n: number }).n === 18 && marks(conn) === "home_leisure,leisure_catalog" && JSON.stringify(homeOf(conn).ids) === JSON.stringify(DEFAULT));
    });

    // обновление прежней базы: нет таблиц каталога, есть старый выбор, остальное содержимое
    const f7 = copyDb("upgrade");
    const OTHER = ["hotel_contacts", "home_care_block", "showcase_placements", "services", "room_categories", "legal_details", "bookings", "guests"];
    const otherBefore = withRaw(f7, (conn) => {
      const tables = OTHER.filter((t) => conn.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(t));
      const mediaOutsideLeisure = conn.prepare("SELECT * FROM media WHERE path NOT LIKE '/images/leisure/%' ORDER BY id").all();
      conn.exec("DROP TRIGGER IF EXISTS trg_media_credits_cleanup; DROP TABLE leisure_place_media; DROP TABLE leisure_place_facts; DROP TABLE leisure_place_categories; DROP TABLE leisure_places; DROP TABLE leisure_catalog; DROP TABLE media_credits;");
      conn.prepare("DELETE FROM legacy_handoff WHERE key = 'leisure_catalog'").run();
      conn.prepare("DELETE FROM media WHERE path LIKE '/images/leisure/%'").run();
      setHome(conn, LEGACY, 0, true);
      return { tables, fp: fingerprint(conn, tables), mediaOutsideLeisure: JSON.stringify(mediaOutsideLeisure) };
    });
    const upgraded = await runChild(["--child-open"], { ...env, DATABASE_PATH: f7 });
    check("обновление прежней базы: открытие создаёт таблицы и переносит каталог", upgraded.code === 0, upgraded.err.slice(-400));
    withRaw(f7, (conn) => {
      check("старый нетронутый выбор заменён на новый (версия 1), метки на месте", JSON.stringify(homeOf(conn).ids) === JSON.stringify(DEFAULT) && homeOf(conn).revision === 1 && marks(conn) === "home_leisure,leisure_catalog");
      check("содержимое остальных таблиц (контакты, Care, услуги, номера, реквизиты) сохранено", fingerprint(conn, otherBefore.tables) === otherBefore.fp, otherBefore.tables.join());
      check("прочие строки media сохранены", JSON.stringify(conn.prepare("SELECT * FROM media WHERE path NOT LIKE '/images/leisure/%' ORDER BY id").all()) === otherBefore.mediaOutsideLeisure);
    });

    // замена трёх фото CC BY-SA на сгенерированные иллюстрации в уже созданном каталоге
    {
      const { handoffLeisureIllustrations } = await import("@/lib/db/leisureIllustrationsHandoff");
      const { leisureIllustrationReplacements } = await import("@/config/things-to-do.seed");
      const file = copyDb("illustrations");
      withRaw(file, (conn) => {
        const photosOf = (id: string) => conn.prepare("SELECT m.path AS path, lm.alt AS alt, m.id AS mid FROM leisure_place_media lm JOIN media m ON m.id = lm.media_id WHERE lm.place_id = ? ORDER BY lm.position").all(id) as { path: string; alt: string; mid: number }[];
        const revOf = (id: string) => (conn.prepare("SELECT revision FROM leisure_places WHERE id = ?").get(id) as { revision: number }).revision;
        check("у нового набора фото трёх объектов — сгенерированные иллюстрации, не прежние файлы", leisureIllustrationReplacements.every((r) => photosOf(r.placeId).every((p) => p.path.endsWith("-generated.jpg"))) && leisureIllustrationReplacements.every((r) => !fs.existsSync(path.join("public", r.from))));
        check("новая база: прежних путей нет, метка поставлена, повтор ничего не делает", marksOf(conn, "leisure_illustrations") === 1 && handoffLeisureIllustrations(conn) === null);
        // имитация базы до замены: прежние файлы у трёх объектов, у одного из них фото меняли
        const oldMedia = (p: string, author: string) => {
          const id = Number(conn.prepare("INSERT INTO media (source, path) VALUES ('static_demo', ?)").run(p).lastInsertRowid);
          conn.prepare("INSERT INTO media_credits (media_id, author, license) VALUES (?, ?, 'CC BY-SA 4.0')").run(id, author);
          return id;
        };
        const [a, b, c] = leisureIllustrationReplacements;
        const oa = oldMedia(a!.from, "Старый Автор А");
        const ob = oldMedia(b!.from, "Старый Автор Б");
        const oc = oldMedia(c!.from, "Старый Автор В");
        for (const [r, oid] of [[a!, oa], [b!, ob], [c!, oc]] as const) conn.prepare("UPDATE leisure_place_media SET media_id = ? WHERE place_id = ?").run(oid, r.placeId);
        // владелец добавил второе фото объекту c
        const extra = Number(conn.prepare("INSERT INTO media (source, path) VALUES ('static_demo', '/images/leisure/campfire-evening.jpg') ON CONFLICT (source, path) DO UPDATE SET path = path RETURNING id").pluck().get());
        conn.prepare("INSERT INTO leisure_place_media (place_id, media_id, position, alt) VALUES (?, ?, 1, 'своё')").run(c!.placeId, extra);
        conn.prepare("DELETE FROM legacy_handoff WHERE key = 'leisure_illustrations'").run();
        const before = { a: revOf(a!.placeId), b: revOf(b!.placeId), c: revOf(c!.placeId) };
        const replaced = handoffLeisureIllustrations(conn);
        check("замена: два нетронутых объекта получили иллюстрации, версия +1", replaced === 2 && photosOf(a!.placeId)[0]!.path.endsWith("-generated.jpg") && photosOf(b!.placeId)[0]!.path.endsWith("-generated.jpg") && revOf(a!.placeId) === before.a + 1 && revOf(b!.placeId) === before.b + 1);
        check("объект с изменённым владельцем списком фото не тронут", photosOf(c!.placeId).length === 2 && photosOf(c!.placeId)[0]!.path === c!.from && revOf(c!.placeId) === before.c);
        const credit = (mid: number) => conn.prepare("SELECT author, license FROM media_credits WHERE media_id = ?").get(mid) as { author: string; license: string } | undefined;
        const newCredit = credit(photosOf(a!.placeId)[0]!.mid);
        check("новому файлу записано «сгенерированная иллюстрация», прежние автор и лицензия ему не приписаны", /Сгенерированная иллюстрация/.test(newCredit?.author ?? "") && !/CC BY/.test(newCredit?.license ?? "") && credit(oa)?.author === "Старый Автор А");
        check("метка есть, повтор — null и ничего не меняет", marksOf(conn, "leisure_illustrations") === 1 && handoffLeisureIllustrations(conn) === null && photosOf(c!.placeId).length === 2);
      });
    }

    // ── 8. привязка гида ──
    console.log("\n7. Привязка гида к подразделению:");
    {
      const cfg = leisureConfig as { guideDepartmentId: number | null };
      const saved = cfg.guideDepartmentId;
      try {
        cfg.guideDepartmentId = null;
        check("не назначено — контакты удалять можно", departmentContactUsedBy(db, 7, DEPARTMENT_CONTACT_REFERENCES).length === 0);
        cfg.guideDepartmentId = 7;
        const used = departmentContactUsedBy(db, 7, DEPARTMENT_CONTACT_REFERENCES);
        check("назначено — контакт 7 защищён от удаления, причина называет «Чем заняться»", used.length === 1 && /Чем заняться/.test(used[0]!), used.join());
        check("другой контакт не затронут", departmentContactUsedBy(db, 8, DEPARTMENT_CONTACT_REFERENCES).length === 0);
      } finally {
        cfg.guideDepartmentId = saved;
      }
    }

    // ── 9. исходники и файлы ──
    console.log("\n8. Исходники и файлы:");
    const src = (p: string) => fs.readFileSync(p, "utf8");
    const card = src("components/leisure/LeisureCard.tsx");
    check("карточка: один интерактивный элемент (Link или button), вложенных ссылок нет", !/<a[\s>]/.test(card) && (card.match(/<Link\b/g) ?? []).length <= 1 && (card.match(/<button\b/g) ?? []).length <= 1);
    const catalog = src("components/leisure/LeisureCatalog.tsx");
    check("каталог: кнопка раскрытия с aria-expanded и aria-controls; разбиение через splitCatalog", /aria-expanded/.test(catalog) && /aria-controls/.test(catalog) && /splitCatalog/.test(catalog));
    check("Hero без виджета бронирования и формы", !/<form|<input/.test(src("components/leisure/LeisureHero.tsx")));
    check("карта: общий статус тайлов, изоляция слоёв Leaflet, прокрутка страницы не перехватывается", /onTileStatus/.test(src("components/leisure/LeisureLeafletMap.tsx")) && /isolation/.test(src("components/map/yandexLeaflet.ts")) && /pageScroll/.test(src("components/leisure/LeisureLeafletMap.tsx")));
    {
      // Камера и выбор (поведение в браузере проверено отдельно, здесь — договорённости исходников, которые его держат)
      const leaflet = src("components/leisure/LeisureLeafletMap.tsx");
      const leafletMap = src("components/leisure/LeisureMap.tsx");
      check("карта: состав мест сравнивается по содержимому (подпись), а не по ссылке на массив — выбор и перерисовка не сбрасывают вид", /const signature = places\.map/.test(leaflet) && !/\[places[,\]]/.test(leaflet));
      check("карта: обзор — при первом размере, реальной смене состава и по «Вернуть общий вид»; масштаб при выборе не меняется (только panBy, без setView/fitBounds в эффекте выбора)", /fittedSignatureRef\.current !== signature/.test(leaflet) && /showAll:/.test(leaflet) && !/setZoom|flyTo/.test(leaflet) && leaflet.slice(leaflet.indexOf("// Выбранное место:")).split("fitTo(").length === 1);
      check("карта: шаг масштаба обзора дробный (без целого округления), поля учитывают кнопки и логотип Яндекса", /FIT_ZOOM_SNAP = 0\.25/.test(leaflet) && /paddingBottomRight/.test(leaflet));
      check("карта: отель — отдельная метка с домиком и постоянной подписью; общая метка других карт не используется", /leisureHotelMarker/.test(leaflet) && !/hotelMarker\b/.test(leaflet.replace(/leisureHotelMarker/g, "")) && /yandexLeaflet/.test(leaflet));
      check("карта: плашка — крестик «Снять выбор места» и кнопка «Вернуть общий вид» с подписями из конфига, плашка над логотипом Яндекса", /clearSelectionLabel/.test(leafletMap) && /resetViewLabel/.test(leafletMap) && /bottom-14/.test(leafletMap) && leisureConfig.page.map.resetViewLabel === "Вернуть общий вид" && leisureConfig.page.map.clearSelectionLabel.trim() !== "");
      check("карта: кнопка «Вернуть общий вид» только когда вид отличается от обзора; автосдвиг ради метки обзор не меняет; фильтр пересчитывает обзор", /viewDiffers && \(/.test(leafletMap) && /onViewChange=\{setViewDiffers\}/.test(leafletMap) && /atOverview/.test(leaflet) && /referenceRef\.current = \{ center/.test(leaflet) && /fittedSignatureRef\.current !== signature/.test(leaflet));
      check("карта: разведение зависит от масштаба и состава, не от выбора и сдвига (applySpread — при смене состава, метки отеля и масштаба; в эффекте выбора его нет)", leaflet.includes('map.on("zoomend", applySpread)') && !leaflet.slice(leaflet.indexOf("// Выбранное место:")).includes("applySpread") && /stroke-foreground\/55/.test(leaflet) && /circleMarker/.test(leaflet));
      {
        const spread = await import("@/lib/leisureMapSpread");
        const hotel = { center: { x: 500, y: 300 }, radius: 22, label: { halfWidth: 50, top: 26, bottom: 50 } };
        const far = spread.spreadMarkers([{ id: "a", p: { x: 100, y: 100 } }, { id: "b", p: { x: 900, y: 600 } }], hotel);
        const onHotel = spread.spreadMarkers([{ id: "a", p: { x: 502, y: 298 } }], hotel);
        const underLabel = spread.spreadMarkers([{ id: "a", p: { x: 500, y: 340 } }], hotel);
        const place = (id: string, offsets: Map<string, { x: number; y: number }>, p: { x: number; y: number }) => ({ x: p.x + (offsets.get(id)?.x ?? 0), y: p.y + (offsets.get(id)?.y ?? 0) });
        const need = spread.PIN_RADIUS + spread.PIN_GAP;
        const clearOfHotel = (at: { x: number; y: number }) => Math.hypot(at.x - 500, at.y - 300) >= 22 + need - 0.01 && Math.hypot(at.x - Math.min(Math.max(at.x, 450), 550), at.y - Math.min(Math.max(at.y, 326), 350)) >= need - 0.01;
        check("разведение: далёкие метки не трогаются (при достаточном приближении метка возвращается на место)", far.size === 0);
        check("разведение: метка на домике и метка под подписью отеля отводятся и перестают их задевать", onHotel.size === 1 && clearOfHotel(place("a", onHotel, { x: 502, y: 298 })) && underLabel.size === 1 && clearOfHotel(place("a", underLabel, { x: 500, y: 340 })));
        const dist = (offsets: Map<string, { x: number; y: number }>, id: string) => Math.hypot(offsets.get(id)?.x ?? 0, offsets.get(id)?.y ?? 0);
        check("разведение: отвод минимален — на домике около радиус домика + радиус метки + зазор, у соседней метки ровно до зазора между краями", dist(onHotel, "a") <= 22 + need + 4 && dist(onHotel, "a") >= 22 + need - 6 - 2 && (() => { const nb = spread.spreadMarkers([{ id: "p", p: { x: 200, y: 200 } }, { id: "q", p: { x: 220, y: 200 } }], null); const d = Math.hypot(220 + (nb.get("q")?.x ?? 0) - 200, 200 + (nb.get("q")?.y ?? 0) - 200); return d >= spread.PIN_RADIUS * 2 + spread.PIN_GAP - 0.01 && d <= spread.PIN_RADIUS * 2 + spread.PIN_GAP + 1.5; })());
        check("разведение: направление к центру остальных не удлиняет отвод — ближайшее положение выигрывает у «внутреннего»", (() => { const items = [{ id: "a", p: { x: 500, y: 300 } }, { id: "far", p: { x: 500, y: 900 } }]; const o = spread.spreadMarkers(items, hotel); return dist(o, "a") <= 22 + need + 4; })());
        const same = [0, 1, 2, 3].map((n) => ({ id: `m${n}`, p: { x: 200, y: 200 } }));
        const co = spread.spreadMarkers(same, null);
        const finals = same.map((item) => place(item.id, co, item.p));
        const apart = finals.every((a, i) => finals.every((b, j) => i === j || Math.hypot(a.x - b.x, a.y - b.y) >= spread.PIN_RADIUS * 2 + spread.PIN_GAP));
        check("разведение: совпадающие координаты — первая метка на месте, остальные различимы и не перекрываются", !co.has("m0") && co.size === 3 && apart);
        const again = spread.spreadMarkers(same, null);
        check("разведение: детерминировано — тот же состав и масштаб дают те же отводы (выбор и перерисовки метки не двигают)", JSON.stringify([...co]) === JSON.stringify([...again]));
        const inArea = spread.spreadMarkers([{ id: "a", p: { x: 300, y: 100 } }, { id: "b", p: { x: 300, y: 104 } }], null, { minX: 0, minY: 80, maxX: 600, maxY: 400 });
        const moved = place("b", inArea, { x: 300, y: 104 });
        check("разведение: отведённая метка остаётся внутри области обзора, если там есть место", inArea.size === 1 && moved.y >= 80 && moved.y <= 400 && moved.x >= 0 && moved.x <= 600);
        check("кнопка обзора: допуск и гистерезис (не мигает из-за округления; показывается при сдвиге больше 10 px, скрывается при возврате ближе 6 px)", !spread.viewDiffers(0, 5, false) && spread.viewDiffers(0, 12, false) && spread.viewDiffers(0, 8, true) && !spread.viewDiffers(0, 5, true) && spread.viewDiffers(0.25, 0, false) && !spread.viewDiffers(0.01, 0, false));
      }
    }
    check("окно подробностей: примечание и кнопка есть, автор фото не выводится", /note/.test(src("components/leisure/LeisureDetails.tsx")) && /cta/.test(src("components/leisure/LeisureDetails.tsx")) && !/credit/i.test(src("components/leisure/LeisureDetails.tsx")));
    check("публичных подписей авторов нет: нет компонента источников, строки авторства, секции «Планируете поездку?» и вывода credit в окне", !fs.existsSync("components/leisure/LeisureCredits.tsx") && !fs.existsSync("components/leisure/LeisureRoomsCta.tsx") && !/credits:|roomsCta/.test(src("config/things-to-do.config.ts")) && !/credit/i.test(src("components/leisure/LeisureDetails.tsx")) && !/Фото в шапке|credit/i.test(src("app/(site)/things-to-do/page.tsx")));
    const dir = "public/images/leisure";
    const onDisk = fs.readdirSync(dir, { withFileTypes: true }).filter((e) => e.isFile() && !e.name.startsWith(".") && e.name !== "CREDITS.md").map((e) => e.name);
    const referenced = new Set<string>();
    for (const p of leisureSeed.places) for (const ph of p.photos) referenced.add(ph.src);
    referenced.add(leisureConfig.page.hero.image.src);
    referenced.add(leisureConfig.guide.image.src);
    const creditedSrc = new Map<string, boolean>();
    for (const p of leisureSeed.places) for (const ph of p.photos) creditedSrc.set(ph.src, !fields.creditIsEmpty(ph.credit));
    creditedSrc.set(leisureConfig.page.hero.image.src, !fields.creditIsEmpty(leisureConfig.page.hero.image.credit));
    creditedSrc.set(leisureConfig.guide.image.src, !fields.creditIsEmpty(leisureConfig.guide.image.credit));
    const thirdParty = [...referenced].filter((s) => s.startsWith(fields.THIRD_PARTY_PHOTOS));
    const ownPhotos = [leisureConfig.guide.image];
    check("фото блока гида — свой файл сайта (не из папки сторонних), лежит на диске, есть подпись", ownPhotos.every((p) => !p.src.startsWith(fields.THIRD_PARTY_PHOTOS) && fs.existsSync(path.join("public", p.src)) && p.alt.trim() !== "") && ownPhotos.map((p) => p.src).join() === "/images/things-to-do/guide.jpg");
    // Необязательно: исходники заказчика (incoming/) лежат только на диске владельца и в репозиторий не входят
    const incoming = path.join(dir, "incoming");
    if (fs.existsSync(incoming)) {
      const sources = ["guide.png", "matlas-plateau.png", "sarykum-dune.png", "tarki-tau-view.png"];
      check("локальные исходники заказчика на месте (incoming/, необязательная проверка)", sources.every((n) => fs.existsSync(path.join(incoming, n))), sources.filter((n) => !fs.existsSync(path.join(incoming, n))).join());
    } else console.log("  – incoming/ нет: проверка локальных исходников пропущена (не обязательна)");
    check("каждый файл из набора и конфига лежит на диске; каждый файл на диске использован", thirdParty.every((s) => fs.existsSync(path.join("public", s))) && onDisk.every((n) => referenced.has(`/images/leisure/${n}`)), onDisk.filter((n) => !referenced.has(`/images/leisure/${n}`)).join());
    check("у каждого стороннего фото в наборе есть автор и лицензия", thirdParty.every((s) => creditedSrc.get(s) === true), thirdParty.filter((s) => creditedSrc.get(s) !== true).join());
    const creditsDoc = fs.existsSync(path.join(dir, "CREDITS.md")) ? src(path.join(dir, "CREDITS.md")) : "";
    check("CREDITS.md перечисляет каждый файл каталога", onDisk.every((n) => creditsDoc.includes(n)), onDisk.filter((n) => !creditsDoc.includes(n)).join());

    // ── 10. HTTP ──
    if (SKIP_HTTP) {
      console.log("\n   (HTTP пропущен: --skip-http)");
    } else {
      console.log("\n9. HTTP:");
      const port = await freePort();
      const distDir = path.join("tmp", "leisure-check", "next");
      const serverEnv: NodeJS.ProcessEnv = { ...env, PUBLIC_SITE_URL: `http://127.0.0.1:${port}`, PANORAMA_CHECK_DIST_DIR: distDir, YANDEX_TILES_API_KEY: "check-key-not-real", ...(PROD ? { NODE_ENV: "production" } : {}) };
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

      // выбор главной для HTTP-части: объект «horse-riding» удалён проверкой выше, поэтому берём три оставшихся из исходных
      const HTTP_HOME = ["sulak-canyon", "matlas-plateau", "hotel-campfire"];
      homeSave(HTTP_HOME);

      const anonPage = await request(port, "GET", "/admin/leisure", undefined, { anon: true });
      check("без входа страница админки — перенаправление на вход", anonPage.status >= 300 && anonPage.status < 400 && /\/admin\/login/.test(anonPage.location ?? ""), `${anonPage.status} ${anonPage.location}`);
      const anonCalls = await Promise.all([
        request(port, "POST", "/api/admin/leisure/places", { expectedCatalogVersion: "0", title: "x", kind: "external", primaryCategory: "nearby" }, { anon: true }),
        request(port, "PATCH", "/api/admin/leisure/places/sulak-canyon", {}, { anon: true }),
        request(port, "DELETE", "/api/admin/leisure/places/sulak-canyon", { expectedRevision: 1 }, { anon: true }),
        request(port, "PUT", "/api/admin/leisure/places/order", { expectedCatalogVersion: "0", ids: [] }, { anon: true }),
        request(port, "PUT", "/api/admin/leisure/home", { expectedVersion: "0", ids: [] }, { anon: true }),
      ]);
      check("все ручки без входа — 401, ничего не изменено", anonCalls.every((r) => r.status === 401), anonCalls.map((r) => r.status).join());

      // публичная страница
      const pageRes = await request(port, "GET", "/things-to-do", undefined, { anon: true });
      const pt = text(pageRes.body);
      const views = view.buildLeisureViews(records(), ctx);
      check("/things-to-do открывается; Hero с заголовком из конфига; крошки", pageRes.status === 200 && pt.includes(leisureConfig.page.hero.heading) && pt.includes(leisureConfig.page.crumbLabel), String(pageRes.status));
      check("в Hero нет виджета бронирования", !/Проверить даты|<form/.test(pageRes.body.slice(pageRes.body.indexOf("<main"), pageRes.body.indexOf("<h2"))));
      check("первые шесть карточек на странице; кнопка «Показать ещё» свёрнута (aria-expanded=false)", views.slice(0, 6).every((v) => pt.includes(v.title)) && pt.includes(leisureConfig.page.filters.showMore) && /aria-expanded="false"/.test(pageRes.body));
      check("прежние скрытые объекты на странице не показываются", records().filter((r) => !r.published).every((r) => r.title === "" || !pt.includes(r.title)));
      check("фильтр: «Все» и категории — кнопки с aria-pressed", /aria-pressed="true"[^>]*>\s*Все/.test(pageRes.body) && view.visibleLeisureCategories(views).every((c) => pt.includes(c.label)));
      check("на странице нет ни «Источников фотографий», ни строки авторства, ни имён авторов и лицензий", !/<details/.test(pageRes.body) && !/Источники фотографий|Фото в шапке|Об авторе фото|CC BY|Sobolev Alexander|Slavyanochka|Alexey Komarov/.test(pt));
      const guideHtml = pageRes.body.slice(pageRes.body.indexOf('aria-labelledby="leisure-guide-heading"'));
      check("«Экскурсии с гидом»: одна карточка с фактами и действиями, без «Узнать подробнее», «Связаться с гидом» и перехода на /contacts", pt.includes(leisureConfig.guide.heading) && leisureConfig.guide.facts.every((f) => pt.includes(f.text)) && !/Узнать подробнее|Связаться с гидом|Уточнить экскурсию/.test(guideHtml.slice(0, guideHtml.indexOf("</section>"))) && !/href="\/contacts"/.test(guideHtml.slice(0, guideHtml.indexOf("</section>"))));
      check("«Экскурсии с гидом»: «Позвонить» — tel:, мессенджеры — внешние ссылки в новой вкладке (общие контакты отеля)", /<a [^>]*href="tel:\+?\d+"[^>]*>[\s\S]*?Позвонить/.test(guideHtml.slice(0, guideHtml.indexOf("</section>"))) && /href="https:\/\/(t\.me|wa\.me)\/[^"]+"[^>]*target="_blank"/.test(guideHtml.slice(0, guideHtml.indexOf("</section>"))));
      check("финальной секции «Планируете поездку?» нет; после блока гида — подвал", !pt.includes("Планируете поездку") && pt.includes(leisureConfig.guide.heading));
      const external = [...pageRes.body.matchAll(/<a [^>]*href="(https?:[^"]+)"[^>]*>/g)];
      check("внешние ссылки страницы — https, в новой вкладке с noopener", external.every((m) => m[1]!.startsWith("https://") && /rel="[^"]*noopener/.test(m[0]) && /target="_blank"/.test(m[0])), external.filter((m) => !/noopener/.test(m[0])).map((m) => m[1]).join());
      check("секция карты есть (ключ задан, места с координатами есть)", pt.includes(leisureConfig.page.map.heading));
      const nav = text(pageRes.body.slice(0, pageRes.body.indexOf("<main")));
      check("«Чем заняться» есть в навигации", nav.includes("Чем заняться"));
      const imgs = [...new Set([...pageRes.body.matchAll(/\/_next\/image\?url=([^&"]+)/g)].map((m) => decodeURIComponent(m[1]!)))].filter((u) => u.startsWith("/images/leisure/")).slice(0, 4);
      check("фотографии каталога отдаются сайтом", imgs.length > 0 && (await Promise.all(imgs.map((u) => request(port, "GET", u, undefined, { anon: true })))).every((r) => r.status === 200), imgs.join());

      // главная и /about
      const homePage = await request(port, "GET", "/", undefined, { anon: true });
      const ht = text(homePage.body);
      const defaultTitles = HTTP_HOME.map((id) => byId(id).title);
      check("главная: заголовки блока «ДОСУГ И ОКРЕСТНОСТИ» / «Идеи для вашего отдыха» / «Смотреть все идеи»", ht.includes("ДОСУГ И ОКРЕСТНОСТИ") && ht.includes("Идеи для вашего отдыха") && ht.includes("Смотреть все идеи") && /href="\/things-to-do"/.test(homePage.body));
      const at = defaultTitles.map((t) => ht.indexOf(t));
      check("главная: три объекта по умолчанию в порядке выбора", at.every((i) => i > 0) && at[0]! < at[1]! && at[1]! < at[2]!, JSON.stringify(at));
      const aboutPage = await request(port, "GET", "/about", undefined, { anon: true });
      check("/about: подсказка карточки «Чем заняться» — новая", text(aboutPage.body).includes("Поездки по Дагестану, активный отдых и впечатления в отеле."));

      // админка
      const login = await request(port, "POST", "/api/admin/auth/login", ADMIN);
      check("вход владельца", login.status === 200 && cookie !== "", String(login.status));
      const adminCatalog = await request(port, "GET", "/admin/leisure");
      const act = text(adminCatalog.body);
      check("админка «Каталог»: страница открывается, объекты и действия на месте", adminCatalog.status === 200 && act.includes(byId("sulak-canyon").title) && /Новый объект/.test(act), String(adminCatalog.status));
      check("в меню админки есть «Чем заняться»", act.includes("Чем заняться") && /href="\/admin\/leisure"/.test(adminCatalog.body));
      const editor = await request(port, "GET", "/admin/leisure/places/sulak-canyon");
      check("редактор объекта открывается; неизвестный объект — 404", editor.status === 200 && text(editor.body).includes(byId("sulak-canyon").title) && (await request(port, "GET", "/admin/leisure/places/net-takogo")).status === 404);
      const adminHome = await request(port, "GET", "/admin/leisure/home");
      check("вкладка «На главной» открывается", adminHome.status === 200 && text(adminHome.body).includes(byId("sulak-canyon").title));

      const api = (method: string, p: string, body?: unknown, o?: { raw?: string; origin?: string | null }) => request(port, method, p, body, o);
      const wrongOrigin = await api("PUT", "/api/admin/leisure/home", { expectedVersion: home().version, ids: HTTP_HOME }, { origin: "https://evil.example" });
      const noOrigin = await api("PUT", "/api/admin/leisure/home", { expectedVersion: home().version, ids: HTTP_HOME }, { origin: null });
      check("чужой или отсутствующий Origin — 403, ничего не записано", wrongOrigin.status === 403 && noOrigin.status === 403 && JSON.stringify(home().placeIds) === JSON.stringify(HTTP_HOME), `${wrongOrigin.status}/${noOrigin.status}`);
      const badJson = await api("PATCH", "/api/admin/leisure/places/sulak-canyon", undefined, { raw: "{не json" });
      const extraKey = await api("PATCH", "/api/admin/leisure/places/sulak-canyon", { ...patchOf(byId("sulak-canyon")), expectedRevision: byId("sulak-canyon").revision, лишнее: 1 });
      check("битое тело и лишние ключи — 400", badJson.status === 400 && extraKey.status === 400, `${badJson.status}/${extraKey.status}`);

      const cur = byId("sulak-canyon");
      const body = (over: Partial<Patch> = {}) => ({ ...patchOf(byId("sulak-canyon")), expectedRevision: byId("sulak-canyon").revision, ...over });
      const s3 = snapshot();
      const incompleteHttp = await api("PATCH", "/api/admin/leisure/places/sulak-canyon", body({ description: "" }));
      check("PATCH: публикация без полного текста — 400 incomplete, ничего не записано", incompleteHttp.status === 400 && incompleteHttp.json.error === "incomplete" && snapshot() === s3, JSON.stringify(incompleteHttp.json));
      const invalidHttp = await api("PATCH", "/api/admin/leisure/places/sulak-canyon", body({ coordinates: { lat: 200, lng: 0 } }));
      check("PATCH: недопустимые координаты — 400 invalid", invalidHttp.status === 400 && invalidHttp.json.error === "invalid" && snapshot() === s3);
      const missing404 = await api("PATCH", "/api/admin/leisure/places/net-takogo", body());
      check("PATCH: неизвестный объект — 404", missing404.status === 404);
      const ok200 = await api("PATCH", "/api/admin/leisure/places/sulak-canyon", body({ summary: "Новый краткий текст из проверки" }));
      check("PATCH: 200 и новая версия", ok200.status === 200 && ok200.json.revision === cur.revision + 1 && byId("sulak-canyon").summary === "Новый краткий текст из проверки", JSON.stringify(ok200.json));
      const stale409 = await api("PATCH", "/api/admin/leisure/places/sulak-canyon", { ...body(), expectedRevision: cur.revision });
      check("PATCH: устаревшая версия — 409 stale", stale409.status === 409 && stale409.json.error === "stale");
      const pubText = text((await api("GET", "/things-to-do", undefined, { origin: null })).body);
      check("правка сразу видна на публичной странице", pubText.includes("Новый краткий текст из проверки"));

      const created = await api("POST", "/api/admin/leisure/places", { expectedCatalogVersion: store.readCatalogVersion(db), title: "Новая идея из проверки", kind: "external", primaryCategory: "active" });
      check("POST: 201, id и новая версия каталога", created.status === 201 && typeof created.json.id === "string" && /^leisure_[0-9a-f]{10}$/.test(created.json.id as string), JSON.stringify(created.json));
      const createdId = created.json.id as string;
      const pubWithDraft = text((await api("GET", "/things-to-do", undefined, { origin: null })).body);
      check("новый объект скрыт: на сайте его нет", !pubWithDraft.includes("Новая идея из проверки"));
      const publishNew = await api("PATCH", `/api/admin/leisure/places/${createdId}`, { ...patchOf(byId(createdId)), expectedRevision: byId(createdId).revision, published: true });
      check("публикация нового неполного — 400 incomplete с перечнем", publishNew.status === 400 && publishNew.json.error === "incomplete" && Array.isArray(publishNew.json.missing) && (publishNew.json.missing as unknown[]).length >= 3, JSON.stringify(publishNew.json));
      const staleCreate409 = await api("POST", "/api/admin/leisure/places", { expectedCatalogVersion: "0", title: "Ещё", kind: "external", primaryCategory: "active" });
      check("POST из устаревшей вкладки — 409", staleCreate409.status === 409);

      // скрытый объект главной
      const campfire = byId("hotel-campfire");
      const hide = await api("PATCH", `/api/admin/leisure/places/${campfire.id}`, { ...patchOf(campfire), expectedRevision: campfire.revision, published: false });
      const homeHidden = text((await api("GET", "/", undefined, { origin: null })).body);
      const adminHomeHidden = text((await api("GET", "/admin/leisure/home")).body);
      check("скрыли выбранный объект: с главной он исчез, в админке «На главной» остался с предупреждением", hide.status === 200 && !homeHidden.includes(campfire.title) && adminHomeHidden.includes(campfire.title) && /скрыт|не показывается/.test(adminHomeHidden) && JSON.stringify(home().placeIds) === JSON.stringify(HTTP_HOME));
      const hiddenPublic = text((await api("GET", "/things-to-do", undefined, { origin: null })).body);
      check("скрытый объект исчез и с публичной страницы каталога", !hiddenPublic.includes(campfire.title));
      const show = await api("PATCH", `/api/admin/leisure/places/${campfire.id}`, { ...patchOf(byId(campfire.id)), expectedRevision: byId(campfire.id).revision, published: true });
      check("опубликовали снова: возвращается на свою позицию на главной", show.status === 200 && text((await api("GET", "/", undefined, { origin: null })).body).includes(campfire.title));

      const putHome = (ids: string[], expectedVersion = home().version) => api("PUT", "/api/admin/leisure/home", { expectedVersion, ids });
      const tooMany = await putHome([...HTTP_HOME, "derbent"]);
      const dupHttp = await putHome([HTTP_HOME[0]!, HTTP_HOME[0]!]);
      const unkHttp = await putHome(["net-takogo"]);
      const unavailableHttp = await putHome([HTTP_HOME[0]!, createdId]);
      check("главная: 4 → 400 too_many; дубль → 400; неизвестный → 400 not_found; скрытый новый → 400 unavailable", tooMany.status === 400 && tooMany.json.error === "too_many" && dupHttp.json.error === "duplicate" && unkHttp.json.error === "not_found" && unavailableHttp.json.error === "unavailable", [tooMany, dupHttp, unkHttp, unavailableHttp].map((r) => `${r.status}:${r.json.error}`).join());
      const tabVersion = home().version;
      check("главная: сохранение 200 с новой версией", (await putHome([HTTP_HOME[2]!, HTTP_HOME[0]!], tabVersion)).status === 200);
      await putHome(HTTP_HOME);
      const staleHome = await putHome([HTTP_HOME[1]!], tabVersion);
      check("главная: A → B → A по HTTP — 409 stale", staleHome.status === 409 && staleHome.json.error === "stale");

      const orderBody = [...records().map((r) => r.id)].reverse();
      const orderStale = await api("PUT", "/api/admin/leisure/places/order", { expectedCatalogVersion: "0", ids: orderBody });
      const orderMismatch = await api("PUT", "/api/admin/leisure/places/order", { expectedCatalogVersion: store.readCatalogVersion(db), ids: orderBody.slice(1) });
      const orderOk = await api("PUT", "/api/admin/leisure/places/order", { expectedCatalogVersion: store.readCatalogVersion(db), ids: orderBody });
      check("порядок: устаревший — 409, неполный — 409 order_mismatch, верный — 200", orderStale.status === 409 && orderMismatch.status === 409 && orderMismatch.json.error === "order_mismatch" && orderOk.status === 200, `${orderStale.status}/${orderMismatch.status}/${orderOk.status}`);
      await api("PUT", "/api/admin/leisure/places/order", { expectedCatalogVersion: store.readCatalogVersion(db), ids: [...orderBody].reverse() });

      const delStale = await api("DELETE", `/api/admin/leisure/places/${createdId}`, { expectedRevision: 99 });
      const delOk = await api("DELETE", `/api/admin/leisure/places/${createdId}`, { expectedRevision: byId(createdId).revision });
      const delMissing = await api("DELETE", `/api/admin/leisure/places/${createdId}`, { expectedRevision: 1 });
      check("удаление: устаревшая версия — 409, верная — 200, повторное — 404", delStale.status === 409 && delOk.status === 200 && delMissing.status === 404 && !records().some((r) => r.id === createdId), `${delStale.status}/${delOk.status}/${delMissing.status}`);
      check("в журнале сервера нет необработанных ошибок", !/unhandled|TypeError|ReferenceError|UnhandledPromiseRejection|Hydration/i.test(serverLog), serverLog.slice(-800));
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
    check("рабочая база не изменена", JSON.stringify(watched.map(stamp)) === JSON.stringify(before), JSON.stringify(watched.map(stamp)));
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
} else if (CHILD_RACE) {
  childRace(CHILD_RACE).catch((error) => {
    process.stdout.write(JSON.stringify({ ok: false, error: String(error) }));
    process.exit(1);
  });
} else {
  main().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
