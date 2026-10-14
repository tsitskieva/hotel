import { spawn, spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import Database from "better-sqlite3";
import { contentDecisions } from "@/config/content-bootstrap";
import { siteConfig } from "@/config/site.config";
import type { ContentSources } from "@/lib/contentBootstrap/derive";
import { configSources } from "@/lib/contentBootstrap/sources";
import { runSync } from "@/lib/contentBootstrap/sync";
import { ShowcaseHandoffRefusal, handoffServiceShowcase } from "@/lib/db/serviceShowcaseHandoff";
import type { FeaturedService } from "@/types";

/**
 * Услуги отеля (задача 20, этап 9): переход витрины на базу (lib/db/serviceShowcaseHandoff.ts),
 * чтение «Ключевых услуг» сайтом (lib/showcase.ts) и записи админки (lib/db/services.ts).
 *
 *   npm run check:services                                # источник — data/hotel.db
 *   DATABASE_PATH=/путь/base.db npm run check:services    # другая существующая база
 *
 * На копиях во временной папке ОС (РАБОЧАЯ БАЗА ТОЛЬКО ЧИТАЕТСЯ), писем нет. Сайт — настоящий
 * код в дочернем процессе (`tsx`), база поднимается тем же `scripts/ensure-admin.ts`, что при
 * выкладке. Ожидания — от конфига, а не от кода перехода: что показывала страница «Услуги» до
 * этапа 9 (карточки конфига, цена из записи услуги), то и показывает после.
 *
 * Проверяет:
 * 1. переход на трёх видах базы — источник (база этапа 8 после переноса этапа 4), «как на
 *    сервере» (без витрины, возможностей и «Ключевых услуг») и новая: карточки как в конфиге,
 *    подпись фото карточки услуги — на связи; ядро услуг, категории, «Главное в номере», фото
 *    категорий и строки media блока не меняются; повторное открытие ничего не пишет;
 * 2. владелец переименовал услуги до выкладки, назвал свою как возможность отеля — переход
 *    проходит: услуги узнаются по id, названия владельца не меняются;
 * 3. восемь открытий разом: переход один, без дублей;
 * 4. отказ (услуги из карточки нет в базе, противоречивый конфиг) — без следов, без метки;
 * 5. метка — единственный признак: после неё конфиг витрины не читается, правки и скрытие
 *    владельца не возвращаются; сайт не читает витрину из конфига;
 * 6. редактор: новая услуга выключена и без карточки; показ без текста — отказ без записи (и по
 *    итоговому состоянию); «предлагать» и «показывать» независимы; снятая с предложения — карточка
 *    без цены; оба порядка; отказ на устаревший список; возможности в блоке не правятся;
 * 7. удаление: никогда не использованная — удаляется вместе с карточкой и связями фото, строка
 *    media остаётся; встречавшаяся в заявке любого статуса — отказ; показанная в блоках этапа 10 —
 *    отказ; заявка с удалённой услугой — `unknown_service`;
 * 8. история: смена цены не меняет сумму прошлой заявки;
 * 9. общие строки media: фото блока «Главное в номере» в карточке услуги со своей подписью —
 *    строка блока не меняется, подпись карточки — своя; прогон команды (`placements_home`) строку не трогает.
 *
 * Падение — код 1. Обязательна при правке lib/db/services.ts, lib/showcase.ts,
 * lib/db/serviceShowcaseHandoff.ts, lib/serviceFields.ts, /api/admin/services/**, страниц
 * «Услуги» в админке и на сайте и всего, что пишет services, service_media, hotel_amenities,
 * showcase_placements.
 */

const SOURCE = path.resolve(process.env.DATABASE_PATH ?? path.join("data", "hotel.db"));
const WORK_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "panorama-services-check-"));
const TSX = path.join(process.cwd(), "node_modules", ".bin", "tsx");
const CARDS: FeaturedService[] = siteConfig.servicesPage?.featured?.items ?? [];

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
const scalar = <T>(dbPath: string, sql: string) => withDb(dbPath, (db) => (db.prepare(sql).pluck().get() as T));

const initEnv = (dbPath: string) => ({
  ...process.env,
  DATABASE_PATH: dbPath,
  ADMIN_EMAIL: "services-check@example.com",
  ADMIN_PASSWORD: randomBytes(12).toString("hex"),
});

/** Поднять базу, как при выкладке (`db:ensure-admin`) */
function init(dbPath: string): { code: number; out: string } {
  const result = spawnSync(TSX, ["scripts/ensure-admin.ts"], { encoding: "utf-8", env: initEnv(dbPath) });
  return { code: result.status ?? 1, out: `${result.stdout}${result.stderr}` };
}

/**
 * Код сайта в дочернем процессе на этой базе. `body` — тело async-функции с модулями services
 * (lib/db/services), showcase (lib/showcase), quote, db; что вернёт, приходит JSON'ом
 */
function site<T>(dbPath: string, body: string): T {
  const code = `(async () => {
    const services = await import("@/lib/db/services");
    const showcase = await import("@/lib/showcase");
    const quote = await import("@/lib/bookingQuote");
    const { db } = await import("@/lib/db");
    const result = await (async () => { ${body} })();
    process.stdout.write("\\n@@" + JSON.stringify(result ?? null));
  })().catch((e) => { console.error(e); process.exit(1); })`;
  const result = spawnSync(TSX, ["-e", code], { encoding: "utf-8", env: { ...process.env, DATABASE_PATH: dbPath } });
  if (result.status !== 0) throw new Error(`код сайта упал: ${result.stderr.slice(-800)}`);
  return JSON.parse(result.stdout.slice(result.stdout.lastIndexOf("@@") + 2)) as T;
}
const call = <T>(dbPath: string, expr: string) => site<T>(dbPath, `return ${expr};`);

/** Вся база: каждая строка каждой таблицы */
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

/**
 * То, что переход витрины трогать не вправе: ядро услуг и заявки, а у базы, где категории уже
 * переключены (этапы 5–8), — и категории с блоком, фото категорий, строки media блока и галереи,
 * удобства. У непереключённой базы (как на сервере сейчас) их при открытии пишут переходы этапов 5–8
 */
function untouchable(dbPath: string, roomsSwitched = hasHandoff(dbPath, "room_overrides"), photosSwitched = true): string {
  return withDb(dbPath, (db) =>
    createHash("sha1")
      .update(
        JSON.stringify([
          // Услуги из возможностей отеля дописывает перенос в единую модель (шаг C2) — их сверяет
          // npm run check:service-model; прежние услуги он не трогает
          db
            .prepare(
              "SELECT id, name, description, price, unit, photo, is_active, sort_order, created_at, updated_at FROM services WHERE id NOT LIKE 'svc_amenity_%' ORDER BY id"
            )
            .all(),
          db.prepare("SELECT * FROM bookings ORDER BY id").all(),
          ...(roomsSwitched ? roomTables(db, photosSwitched) : []),
        ])
      )
      .digest("hex")
  );
}

/**
 * Галерея категорий переключается переходом C7 (метка 'room_photos'): у базы без метки при открытии
 * связи и их строки media появляются — их сверяет check:room-media, здесь они не «неприкосновенные».
 * Колонки связей — явные: `alt` дописан C7
 */
function roomTables(db: Database.Database, photosSwitched: boolean): unknown[] {
  return [
          db.prepare("SELECT * FROM room_categories ORDER BY id").all(),
          ...(photosSwitched ? [db.prepare("SELECT category_id, media_id, sort_order FROM room_category_media ORDER BY category_id, media_id").all()] : []),
          db
            .prepare(
              // Колонки media до C7: жизненный цикл загрузок (M1) дописывает пустые orphaned_at, trashed_at
              `SELECT id, source, path, alt, focal, created_at FROM media WHERE id IN (SELECT feature_media_id FROM room_categories${
                photosSwitched ? " UNION SELECT media_id FROM room_category_media" : ""
              }) ORDER BY id`
            )
            .all(),
          db.prepare("SELECT * FROM amenities ORDER BY id").all(),
  ];
}

function hasHandoff(dbPath: string, key: string): boolean {
  return withDb(dbPath, (db) =>
    db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'legacy_handoff'").get() !== undefined &&
    db.prepare("SELECT 1 FROM legacy_handoff WHERE key = ?").get(key) !== undefined
  );
}

/**
 * Как до перехода витрины (на сервере до выкладки этапа 9): ни витрины, ни возможностей, ни размещений, ни метки.
 * И без переноса в единую модель (шаг C2) и прежнего тизера SPA (C8) — они идут после этапа 9 и на сервере ещё не были
 */
function beforeShowcase(dbPath: string): void {
  exec(
    dbPath,
    `DELETE FROM service_page_media; DELETE FROM service_features; DELETE FROM service_info_facts;
     UPDATE services SET promo_title = NULL, promo_teaser = NULL;
     DELETE FROM legacy_handoff WHERE key = 'service_expanded_legacy';
     DELETE FROM service_facts; DELETE FROM services WHERE id LIKE 'svc_amenity_%';
     UPDATE services SET public_visible = 0, representation = NULL, key_sort_order = NULL, category_key = NULL, category_sort_order = NULL;
     DELETE FROM legacy_handoff WHERE key = 'service_public_model';
     DELETE FROM showcase_placements; DELETE FROM service_media; DELETE FROM hotel_amenities;
     UPDATE services SET display_name = NULL, detail_description = NULL, card_status = NULL, schedule = NULL, details = '[]', note = NULL;
     DELETE FROM media WHERE id NOT IN (SELECT feature_media_id FROM room_categories WHERE feature_media_id IS NOT NULL)
       AND id NOT IN (SELECT media_id FROM room_category_media);
     DELETE FROM legacy_handoff WHERE key = 'service_showcase';`
  );
}

const marker = (dbPath: string) => (hasHandoff(dbPath, "service_showcase") ? 1 : 0);

// ── ожидание от конфига ───────────────────────────────────────────────────────

interface ShownCard {
  title: string;
  description: string;
  image: { src: string; alt: string } | null;
  status: string | null;
  schedule: string | null;
  details: string[];
  note: string | null;
  /** Строка цены есть — и какая */
  price: { price: number; unit: string } | null;
}

/** Факты, которые решения переноса кладут в услугу дословно (решение 7б: «Ранний завтрак по запросу») */
const storedDetails = (serviceId: string) =>
  contentDecisions.serviceLinks.filter((l) => l.serviceId === serviceId && l.title && "store" in l.title && l.title.store === "details").map((l) => l.text);

/**
 * Что показывала страница «Услуги» до этапа 9 для этой базы: карточки конфига по порядку, цена —
 * из записи услуги, если она предлагается. Плюс факты, которые решения владельца этапа 4 кладут
 * в карточку (единственное утверждённое отличие)
 */
function expectedCards(dbPath: string, cards: FeaturedService[] = CARDS): ShownCard[] {
  return cards.map((card) => {
    const row = card.serviceId
      ? withDb(dbPath, (db) => db.prepare("SELECT price, unit, is_active FROM services WHERE id = ?").get(card.serviceId) as
          | { price: number; unit: string; is_active: number }
          | undefined)
      : undefined;
    return {
      title: card.title,
      description: card.description,
      image: card.image ? { src: card.image.src, alt: card.image.alt } : null,
      status: card.status ?? null,
      schedule: card.schedule ?? null,
      details: [...(card.details ?? []), ...(card.serviceId ? storedDetails(card.serviceId) : [])],
      note: card.note ?? null,
      price: row?.is_active ? { price: row.price, unit: row.unit } : null,
    };
  });
}

/**
 * Прежний блок «Ключевые услуги», каким его записал переход этапа 9: строки services_featured по
 * порядку, услуга — колонки витрины и первое фото с подписью на связи, возможность отеля — её строка
 * и фото с подписью файла; цена — у предлагаемой услуги. С шага C4 сайт этот блок не читает (ключевые
 * — из единой модели, lib/showcase.ts), а данные этапа 9 остаются источником переноса C2 — их и
 * сверяет эта проверка. Чтение повторяет прежний код сайта.
 */
function shownCards(dbPath: string): ShownCard[] {
  return withDb(dbPath, (db) => {
    const rows = db
      .prepare("SELECT service_id, hotel_amenity_id FROM showcase_placements WHERE block = 'services_featured' AND group_key = '' ORDER BY sort_order, id")
      .all() as { service_id: string | null; hotel_amenity_id: number | null }[];
    return rows.flatMap((row): ShownCard[] => {
      if (row.service_id !== null) {
        const s = db.prepare("SELECT * FROM services WHERE id = ?").get(row.service_id) as Record<string, unknown> | undefined;
        if (!s || !String(s.detail_description ?? "").trim()) return [];
        const title = String(s.display_name ?? "").trim() ? String(s.display_name) : String(s.name);
        const cover = db
          .prepare("SELECT m.path, l.alt FROM service_media l JOIN media m ON m.id = l.media_id WHERE l.service_id = ? ORDER BY l.sort_order, l.media_id LIMIT 1")
          .get(row.service_id) as { path: string; alt: string | null } | undefined;
        return [
          {
            title,
            description: String(s.detail_description),
            image: cover ? { src: cover.path, alt: cover.alt?.trim() ? cover.alt : title } : null,
            status: (s.card_status as string | null) ?? null,
            schedule: (s.schedule as string | null) ?? null,
            details: JSON.parse(String(s.details)) as string[],
            note: (s.note as string | null) ?? null,
            price: s.is_active ? { price: Number(s.price), unit: String(s.unit) } : null,
          },
        ];
      }
      const h = db
        .prepare("SELECT h.*, m.path, m.alt AS media_alt FROM hotel_amenities h LEFT JOIN media m ON m.id = h.media_id WHERE h.id = ?")
        .get(row.hotel_amenity_id) as Record<string, unknown> | undefined;
      if (!h || !String(h.detail_description ?? "").trim()) return [];
      const title = String(h.name);
      return [
        {
          title,
          description: String(h.detail_description),
          image: h.path ? { src: String(h.path), alt: String(h.media_alt ?? "").trim() ? String(h.media_alt) : title } : null,
          status: (h.card_status as string | null) ?? null,
          schedule: (h.schedule as string | null) ?? null,
          details: JSON.parse(String(h.details)) as string[],
          note: (h.note as string | null) ?? null,
          price: null,
        },
      ];
    });
  });
}

// ── 1. переход на трёх видах базы ─────────────────────────────────────────────

/** Связи фото карточек услуг (без услуг из возможностей отеля — их сверяет npm run check:service-model) */
function cardPhotoLinks(dbPath: string): { id: string; path: string; alt: string | null; fileAlt: string | null }[] {
  return withDb(dbPath, (db) =>
    db
      .prepare(
        "SELECT l.service_id AS id, m.path, l.alt, m.alt AS fileAlt FROM service_media l JOIN media m ON m.id = l.media_id WHERE l.service_id NOT LIKE 'svc_amenity_%' ORDER BY l.service_id, l.sort_order, l.media_id"
      )
      .all()
  ) as { id: string; path: string; alt: string | null; fileAlt: string | null }[];
}

/**
 * Переход витрины на базу. Если у `start` метка перехода уже стоит (рабочая база после выкладки), данные в нём — уже не
 * «карточки конфига»: владелец вправе менять фото (C7, загрузка вместо демо-фото), подписи, тексты и порядок. Сверять их с
 * конфигом нельзя; строго проверяется другое — повторное открытие кодом ничего не меняет: те же карточки, те же связи фото,
 * тот же отпечаток базы и ни одного переноса. Конфиг как эталон остаётся там, где переход действительно идёт (база «как на
 * сервере», новая база, источник без метки).
 */
function checkHandoff(label: string, start: string, opener: "init" | "fresh" = "init"): string {
  const roomsSwitched = hasHandoff(start, "room_overrides");
  const photosSwitched = hasHandoff(start, "room_photos");
  const before = opener === "init" ? untouchable(start, roomsSwitched, photosSwitched) : "";
  const ownerData = opener === "init" && marker(start) === 1;
  const cardsBefore = ownerData ? shownCards(start) : [];
  const linksBefore = ownerData ? cardPhotoLinks(start) : [];
  const expected = opener === "init" ? expectedCards(start) : [];
  const run = opener === "init" ? init(start) : { code: 0, out: "" };
  if (opener === "fresh") expected.push(...expectedCards(start));
  check(`${label}: открытие без ошибок, метка записана`, run.code === 0 && marker(start) === 1, run.out.slice(-400));
  const shown = shownCards(start);
  if (ownerData) {
    check(`${label}: «Ключевые услуги» — карточки владельца открытие не меняет (текст, фото, порядок, цена)`, shown.length > 0 && isDeepStrictEqual(shown, cardsBefore), JSON.stringify(shown).slice(0, 600));
    check(`${label}: каждая карточка услуги с фото показывает первое фото связи с её подписью (или названием)`, shown.every((card) => card.image === null || (card.image.src.length > 0 && card.image.alt.length > 0)));
  } else {
    check(`${label}: «Ключевые услуги» — карточки конфига по порядку, цена из записи услуги`, isDeepStrictEqual(shown, expected), JSON.stringify(shown).slice(0, 600));
  }
  if (opener === "init") check(`${label}: ядро услуг и заявки (у переключённой — и категории, блок, фото, удобства) не изменились`, untouchable(start, roomsSwitched, photosSwitched) === before);
  const links = cardPhotoLinks(start);
  if (ownerData) {
    check(`${label}: фото карточек услуг — связи владельца (файлы, порядок, подписи service_media.alt) открытие не меняет`, links.length > 0 && isDeepStrictEqual(links, linksBefore), JSON.stringify(links));
  } else {
    const wantLinks = CARDS.filter((c) => c.serviceId && c.image)
      .map((c) => ({ id: c.serviceId!, path: c.image!.src, alt: c.image!.alt }))
      .sort((a, b) => a.id.localeCompare(b.id));
    check(
      `${label}: фото карточек услуг — связь с подписью карточки (service_media.alt)`,
      isDeepStrictEqual(links.map(({ id, path: p, alt }) => ({ id, path: p, alt })), wantLinks),
      JSON.stringify(links)
    );
  }
  const settled = fingerprint(start);
  const again = init(start);
  check(`${label}: повторное открытие ничего не пишет`, again.code === 0 && fingerprint(start) === settled && !again.out.includes("[showcase]"));
  return start;
}

// ── 3. восемь открытий разом ──────────────────────────────────────────────────

function initAsync(dbPath: string): Promise<{ code: number; out: string }> {
  return new Promise((resolve) => {
    const child = spawn(TSX, ["scripts/ensure-admin.ts"], { env: initEnv(dbPath) });
    let out = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (out += d));
    child.on("close", (code) => resolve({ code: code ?? 1, out }));
  });
}

async function checkParallel(server: string): Promise<void> {
  console.log("\n3. Восемь открытий разом (база «как на сервере»):");
  const db = copy(server, "parallel");
  const expected = expectedCards(db);
  const runs = await Promise.all(Array.from({ length: 8 }, () => initAsync(db)));
  const switched = runs.filter((r) => r.out.includes("[showcase] переключение")).length;
  check("все восемь без ошибок", runs.every((r) => r.code === 0), runs.map((r) => r.out.slice(-200)).join(" | "));
  check("переход выполнен ровно один раз", switched === 1, `сообщений о переходе: ${switched}`);
  const counts = withDb(db, (x) => ({
    featured: x.prepare("SELECT COUNT(*) FROM showcase_placements WHERE block = 'services_featured'").pluck().get(),
    amenities: x.prepare("SELECT COUNT(*) FROM hotel_amenities").pluck().get(),
    dupAmenities: x.prepare("SELECT COUNT(*) FROM (SELECT name FROM hotel_amenities GROUP BY name HAVING COUNT(*) > 1)").pluck().get(),
    dupMedia: x.prepare("SELECT COUNT(*) FROM (SELECT path FROM media GROUP BY source, path HAVING COUNT(*) > 1)").pluck().get(),
    markers: x.prepare("SELECT COUNT(*) FROM legacy_handoff WHERE key = 'service_showcase'").pluck().get(),
  }));
  check(
    "без дублей: карточки, возможности, строки media, метка",
    counts.featured === CARDS.length && counts.dupAmenities === 0 && counts.dupMedia === 0 && counts.markers === 1,
    JSON.stringify(counts)
  );
  check("и страница та же", isDeepStrictEqual(shownCards(db), expected));
}

// ── 2, 4, 5. переименование, отказы, метка ────────────────────────────────────

function checkOwnerRename(server: string): void {
  console.log("\n2. Владелец переименовал услуги до выкладки:");
  const db = copy(server, "renamed");
  const amenityNames = ["Парковка для гостей", "На связи 24/7", "Лифт", "Детская кроватка"];
  const ids = withDb(db, (x) => x.prepare("SELECT id FROM services ORDER BY sort_order, id").pluck().all() as string[]);
  exec(
    db,
    ids.map((id, i) => `UPDATE services SET name = ${q(amenityNames[i % amenityNames.length]!)} WHERE id = ${q(id)};`).join("\n") +
      `INSERT INTO services (id, name, description, price, unit, sort_order) VALUES ('svc_owner', 'Хранение багажа', '', 300, 'once', 99);`
  );
  // Услуги из возможностей отеля дописывает перенос в единую модель (шаг C2) — названия прежних не меняет
  const names = () => withDb(db, (x) => x.prepare("SELECT id, name FROM services WHERE id NOT LIKE 'svc_amenity_%' ORDER BY id").all());
  const was = names();
  const expected = expectedCards(db);
  const run = init(db);
  check(
    "услуги названы как возможности отеля и своя услуга с таким названием — переход проходит (услуги узнаются по id)",
    run.code === 0 && marker(db) === 1,
    run.out.slice(-400)
  );
  check("карточки — как в конфиге, по id услуг", isDeepStrictEqual(shownCards(db), expected), JSON.stringify(shownCards(db)).slice(0, 400));
  check("названия владельца не изменились", isDeepStrictEqual(names(), was));
}

const q = (s: string) => `'${s.replace(/'/g, "''")}'`;

function checkRefusals(server: string): void {
  console.log("\n4. Отказ — без следов:");
  const cardService = CARDS.find((c) => c.serviceId)?.serviceId;
  if (cardService) {
    const db = copy(server, "refusal-missing");
    exec(db, `DELETE FROM services WHERE id = ${q(cardService)}`);
    const was = fingerprint(db);
    const run = init(db);
    check(
      `услуги ${cardService} из карточки нет в базе — открытие падает, база не изменилась, метки нет`,
      run.code !== 0 && run.out.includes("[showcase]") && fingerprint(db) === was && marker(db) === 0,
      run.out.slice(-300)
    );
  }
  const broken: [string, (s: ContentSources) => void][] = [
    ["карточка ссылается на несуществующую услугу", (s) => (s.featured.find((c) => c.serviceId)!.serviceId = "nope")],
    ["две карточки одной услуги", (s) => s.featured.push(structuredClone(s.featured.find((c) => c.serviceId)!))],
    ["пункт списка совпадает с названием услуги из конфига без решения", (s) => s.catalog[0]!.items.push(s.services.at(-1)!.name)],
  ];
  for (const [name, edit] of broken) {
    const db = copy(server, "refusal");
    init(db);
    exec(db, "DELETE FROM legacy_handoff WHERE key = 'service_showcase'");
    beforeShowcase(db);
    const was = fingerprint(db);
    const sources = structuredClone(configSources);
    edit(sources);
    let error: unknown;
    try {
      withDb(db, (x) => handoffServiceShowcase(x, sources));
    } catch (e) {
      error = e;
    }
    check(`${name} — отказ без записи и без метки`, error instanceof ShowcaseHandoffRefusal && fingerprint(db) === was && marker(db) === 0, String(error));
  }
}

function checkMarker(switched: string): void {
  console.log("\n5. Метка — единственный признак перехода:");
  const db = copy(switched, "marker");
  const was = fingerprint(db);
  const other = structuredClone(configSources);
  other.featured = [];
  withDb(db, (x) => handoffServiceShowcase(x, other));
  check("после метки переход с другим конфигом не меняет ничего", fingerprint(db) === was);

  const transfer = CARDS.find((c) => c.serviceId && c.serviceId !== CARDS[0]?.serviceId)?.serviceId ?? CARDS.find((c) => c.serviceId)!.serviceId!;
  // Строка прежнего блока снята прямо в базе (прежнего переключателя в админке с шага C4 нет), текст — правкой
  exec(db, `DELETE FROM showcase_placements WHERE block = 'services_featured' AND service_id = ${q(transfer)}`);
  const edit = call<{ ok: boolean }>(db, `services.updateService(${q(transfer)}, { showcase: { detailDescription: "Текст владельца" } })`);
  exec(db, "UPDATE service_media SET alt = 'Подпись владельца'");
  const run = init(db);
  const after = withDb(db, (x) => ({
    featured: x.prepare("SELECT COUNT(*) FROM showcase_placements WHERE block = 'services_featured' AND service_id = ?").pluck().get(transfer),
    text: x.prepare("SELECT detail_description FROM services WHERE id = ?").pluck().get(transfer),
    alts: x.prepare("SELECT DISTINCT alt FROM service_media").pluck().all(),
  }));
  check(
    "скрытая карточка, правка текста и подписи владельца после повторного открытия на месте",
    edit.ok && run.code === 0 && after.featured === 0 && after.text === "Текст владельца" && isDeepStrictEqual(after.alts, ["Подпись владельца"]),
    JSON.stringify(after)
  );

  const empty = copy(switched, "marker-empty");
  exec(empty, "DELETE FROM showcase_placements WHERE block = 'services_featured'");
  check("переход не читает витрину из конфига после метки: строк блока нет — их нет", shownCards(empty).length === 0);
  init(empty);
  check("и повторное открытие их не возвращает", shownCards(empty).length === 0);
}

// ── 6–8. редактор, удаление, история ──────────────────────────────────────────

type Patch = { ok: boolean; error?: string };

interface AdminService {
  id: string;
  name: string;
  isActive: boolean;
  public: { visible: boolean; representation: string | null };
  usedInBookings: boolean;
  inDeveloperBlocks: boolean;
  showcase: { displayName: string | null; detailDescription: string | null; details: string[] };
  facts: { key: string; value: string | null }[];
}

function checkEditor(switched: string): void {
  console.log("\n6. Редактор:");
  const db = copy(switched, "editor");
  const admin = (id: string) => call<AdminService | null>(db, `services.getServiceForAdmin(${q(id)})`);
  const keyCards = () => call<{ id: string; title: string; facts: { key: string }[] }[]>(db, "showcase.getKeyServiceCards()");
  const bookable = () => call<string[]>(db, "services.listActiveServices().map((s) => s.id)");

  const created = call<{ id: string; isActive: boolean }>(db, `services.createService({ name: "Поздний выезд", description: "", price: 1500, unit: "once" })`);
  const fresh = admin(created.id)!;
  check(
    "новая услуга — не предлагается и не показывается на сайте, в конце порядка формы",
    !fresh.isActive && !fresh.public.visible && fresh.public.representation === null && !bookable().includes(created.id) &&
      call<string[]>(db, "services.listServices().map((s) => s.id)").at(-1) === created.id
  );
  const quoteNew = call<{ ok: boolean; error?: string }>(
    db,
    `quote.quoteStay({ roomId: ${q(siteConfig.rooms[0]!.id)}, checkIn: "2099-01-10", checkOut: "2099-01-11", guests: 1, upsellIds: [${q(created.id)}] })`
  );
  check("заявка с невключённой услугой — service_inactive", !quoteNew.ok && quoteNew.error === "service_inactive", JSON.stringify(quoteNew));

  const offered = call<Patch>(
    db,
    `services.updateService(${q(created.id)}, { isActive: true, showcase: { displayName: "Выезд до 18:00", detailDescription: "Освободим номер позже — по запросу." } })`
  );
  check(
    "«предлагать» и «показывать» независимы: предлагаемая в заявке, на сайте её нет, тексты сохранены",
    offered.ok && bookable().includes(created.id) && !keyCards().some((c) => c.id === created.id) &&
      admin(created.id)!.showcase.detailDescription === "Освободим номер позже — по запросу."
  );
  const withdrawn = CARDS.find((c) => c.serviceId)!.serviceId!;
  // Шаг C3: у ключевой из переноса есть «Стоимость» из цены заявки — снять с заявки молча нельзя
  const silentWithdraw = call<{ ok: boolean; error?: string; problem?: { code: string } }>(
    db,
    `services.updateService(${q(withdrawn)}, { isActive: false })`
  );
  check(
    "снять с заявки услугу с «Стоимостью» из цены, не задав её значение, — отказ (шаг C3)",
    !silentWithdraw.ok &&
      silentWithdraw.error === "facts_invalid" &&
      silentWithdraw.problem?.code === "price_value_required" &&
      bookable().includes(withdrawn)
  );
  const withoutPrice = JSON.stringify(admin(withdrawn)!.facts.filter((f) => f.key !== "price"));
  call<Patch>(db, `services.updateService(${q(withdrawn)}, { isActive: false, facts: ${withoutPrice} })`);
  const withdrawnCard = keyCards().find((c) => c.id === withdrawn);
  check(
    "снятая с предложения ключевая — карточка на сайте на месте, «Стоимости» нет (её убрали)",
    withdrawnCard !== undefined && !withdrawnCard.facts.some((f) => f.key === "price") && !bookable().includes(withdrawn)
  );
  call<Patch>(db, `services.updateService(${q(withdrawn)}, { isActive: true })`);

  // Порядки. Шаг C3: в «Порядке в форме заявки» только предлагаемые услуги
  const ids = bookable();
  const reversed = [...ids].reverse();
  const inactiveBefore = call<{ id: string; sortOrder: number }[]>(
    db,
    "db.prepare('SELECT id, sort_order AS sortOrder FROM services WHERE is_active = 0 ORDER BY id').all()"
  );
  check(
    "порядок формы заявки: предлагаемые в новом порядке, у непредлагаемых места прежние",
    call<string>(db, `services.reorderServices(${JSON.stringify(reversed)})`) === "ok" &&
      isDeepStrictEqual(bookable(), reversed) &&
      isDeepStrictEqual(
        call<{ id: string; sortOrder: number }[]>(
          db,
          "db.prepare('SELECT id, sort_order AS sortOrder FROM services WHERE is_active = 0 ORDER BY id').all()"
        ),
        inactiveBefore
      )
  );
  check("порядок формы: устаревший состав — stale", call<string>(db, `services.reorderServices(${JSON.stringify(reversed.slice(1))})`) === "stale");
  check(
    "порядок формы: непредлагаемая услуга в списке — stale",
    call<string>(db, `services.reorderServices(${JSON.stringify([...reversed, "svc_amenity_elevator"])})`) === "stale"
  );
  // Состав и порядок «Ключевых услуг» — npm run check:key-services (шаг C4)

  console.log("\n7. Удаление:");
  const linksOf = (id: string) => scalar<number>(db, `SELECT COUNT(*) FROM service_media WHERE service_id = ${q(id)}`);
  // Строка прежнего блока (данные этапа 9 остаются в базе) — удаление услуги снимает и её
  exec(db, `INSERT INTO showcase_placements (block, group_key, service_id, sort_order) VALUES ('services_featured', '', ${q(created.id)}, 99)`);
  const mediaBefore = scalar<number>(db, "SELECT COUNT(*) FROM media");
  check(
    "никогда не использованная — удаляется вместе со строками размещения, строки media остаются",
    call<string>(db, `services.deleteService(${q(created.id)})`) === "ok" && admin(created.id) === null &&
      scalar<number>(db, `SELECT COUNT(*) FROM showcase_placements WHERE service_id = ${q(created.id)}`) === 0 &&
      scalar<number>(db, "SELECT COUNT(*) FROM media") === mediaBefore
  );
  const deletedQuote = call<{ ok: boolean; error?: string }>(
    db,
    `quote.quoteStay({ roomId: ${q(siteConfig.rooms[0]!.id)}, checkIn: "2099-01-10", checkOut: "2099-01-11", guests: 1, upsellIds: [${q(created.id)}] })`
  );
  check("заявка с удалённой услугой — unknown_service", !deletedQuote.ok && deletedQuote.error === "unknown_service");

  // История в любом статусе. Фикстура — своя услуга, чтобы не зависеть от заявок источника
  for (const status of ["pending", "confirmed", "checked_in", "checked_out", "cancelled", "declined", "no_show"]) {
    const s = call<{ id: string }>(db, `services.createService({ name: "История ${status}", description: "", price: 100, unit: "once" })`);
    exec(
      db,
      `INSERT INTO bookings (room_id, check_in, check_out, guests, upsell_ids, guest_name, contact, total_price, status)
       VALUES (${q(siteConfig.rooms[0]!.id)}, '2099-02-01', '2099-02-02', 1, '["other",${JSON.stringify(s.id)}]', 'Проверка услуг', '+79990000000', 100, ${q(status)})`
    );
    const result = call<string>(db, `services.deleteService(${q(s.id)})`);
    check(`встречалась в заявке со статусом ${status} — отказ has_history`, result === "has_history" && admin(s.id)?.usedInBookings === true, result);
  }
  // Подстрока — не ссылка: id, который лишь входит в другой, удалению не мешает
  const prefix = call<{ id: string }>(db, `services.createService({ name: "Без истории", description: "", price: 100, unit: "once" })`);
  exec(
    db,
    `INSERT INTO bookings (room_id, check_in, check_out, guests, upsell_ids, guest_name, contact, total_price, status)
     VALUES (${q(siteConfig.rooms[0]!.id)}, '2099-03-01', '2099-03-02', 1, '["${prefix.id}x"]', 'Проверка услуг', '+79990000000', 100, 'confirmed')`
  );
  check("сравнение — точное по элементу списка, не подстрокой", call<string>(db, `services.deleteService(${q(prefix.id)})`) === "ok");

  // С шага C5 защищает только «Сервис и забота» на главной: список «Ещё для вашего комфорта» ведёт админка
  const linked = contentDecisions.serviceLinks.find((link) => link.block === "home_care")?.serviceId;
  if (linked) {
    // Без истории — чтобы отказ был именно из-за блоков (письма по заявкам — вместе с ними)
    const used = `SELECT id FROM bookings WHERE EXISTS (SELECT 1 FROM json_each(bookings.upsell_ids) j WHERE j.value = ${q(linked)})`;
    exec(db, `DELETE FROM guest_emails WHERE booking_id IN (${used}); DELETE FROM bookings WHERE id IN (${used});`);
    check(
      `услуга, которую упоминает «Сервис и забота» (${linked}), — отказ in_developer_blocks, связи фото на месте`,
      call<string>(db, `services.deleteService(${q(linked)})`) === "in_developer_blocks" && admin(linked) !== null &&
        linksOf(linked) === (CARDS.some((c) => c.serviceId === linked && c.image) ? 1 : 0)
    );
  }

  console.log("\n8. История заявок:");
  const priced = CARDS.find((c) => c.serviceId)!.serviceId!;
  exec(
    db,
    `INSERT INTO bookings (room_id, check_in, check_out, guests, upsell_ids, guest_name, contact, total_price, status)
     VALUES (${q(siteConfig.rooms[0]!.id)}, '2099-04-01', '2099-04-03', 2, '["${priced}"]', 'Проверка цены', '+79990000000', 12345, 'confirmed')`
  );
  call<Patch>(db, `services.updateService(${q(priced)}, { price: 99999, unit: "once", name: "Переименована" })`);
  check(
    "смена цены, способа расчёта и названия услуги не меняет сумму прошлой заявки",
    scalar<number>(db, "SELECT total_price FROM bookings WHERE guest_name = 'Проверка цены'") === 12345
  );
}

// ── 9. общие строки media ─────────────────────────────────────────────────────

function checkSharedMedia(server: string): void {
  console.log("\n9. Общие строки media (блок «Главное в номере» и карточка услуги):");
  const featureRoom = siteConfig.rooms.find((r) => r.feature?.image);
  const card = configSources.featured.find((c) => c.serviceId && c.image);
  if (!featureRoom || !card) {
    console.log("  (в конфиге нет блока с фото или карточки услуги с фото — проверка на демо не применима)");
    return;
  }
  const shared = featureRoom.feature!.image!;
  const db = copy(server, "shared");
  init(db);
  exec(db, "DELETE FROM legacy_handoff WHERE key = 'service_showcase'");
  beforeShowcase(db);
  const featureRow = () =>
    withDb(db, (x) => x.prepare("SELECT m.id, m.path, m.alt, m.focal FROM room_categories rc JOIN media m ON m.id = rc.feature_media_id WHERE rc.id = ?").get(featureRoom.id));
  const wasRow = featureRow();
  const sources = structuredClone(configSources);
  sources.featured.find((c) => c.serviceId === card.serviceId)!.image = { src: shared, alt: "Подпись карточки услуги" };
  withDb(db, (x) => handoffServiceShowcase(x, sources));
  const link = withDb(db, (x) => x.prepare("SELECT media_id, alt FROM service_media WHERE service_id = ?").get(card.serviceId)) as
    | { media_id: number; alt: string }
    | undefined;
  check(
    "карточка держит ту же строку media, что и блок, со своей подписью; строка блока не изменилась",
    isDeepStrictEqual(featureRow(), wasRow) && link?.media_id === (wasRow as { id: number }).id && link.alt === "Подпись карточки услуги",
    JSON.stringify({ link, row: featureRow() })
  );
  const shown = shownCards(db).find((c) => c.image?.src === shared);
  check("на сайте у карточки — её подпись", shown?.image?.alt === "Подпись карточки услуги", JSON.stringify(shown?.image));
  withDb(db, (x) => runSync(x, configSources, ["placements_home"]));
  check(
    "прогон команды (placements_home) строку блока не меняет и не удаляет, связь карточки цела",
    isDeepStrictEqual(featureRow(), wasRow) && scalar<number>(db, `SELECT COUNT(*) FROM service_media WHERE service_id = ${q(card.serviceId!)}`) === 1
  );

  // Фото только карточки (его нет ни в галереях, ни в блоках): прогон команды его не трогает —
  // держит связь карточки
  const own = "/images/rooms/shared/room-bed-detail.png";
  const solo = copy(serverBefore(db), "shared-solo");
  const soloSources = structuredClone(configSources);
  soloSources.featured.find((c) => c.serviceId === card.serviceId)!.image = { src: own, alt: "Только карточка" };
  withDb(solo, (x) => handoffServiceShowcase(x, soloSources));
  const row = () => withDb(solo, (x) => x.prepare("SELECT id, alt, focal FROM media WHERE path = ?").get(own));
  const soloRow = row();
  withDb(solo, (x) => runSync(x, configSources, ["placements_home"]));
  check(
    "строку, которую держит только карточка услуги, прогон команды не удаляет и не переподписывает",
    soloRow !== undefined && isDeepStrictEqual(row(), soloRow),
    JSON.stringify(row())
  );
}

/** Копия базы с той же витриной, но до перехода: для повторного перехода с другим конфигом */
function serverBefore(from: string): string {
  const db = copy(from, "pre");
  beforeShowcase(db);
  return db;
}

// ── запуск ────────────────────────────────────────────────────────────────────

async function main() {
  if (!fs.existsSync(SOURCE)) {
    console.error(`Нет базы ${SOURCE}. Нужна существующая база: npm run db:seed или DATABASE_PATH на неё.`);
    process.exitCode = 1;
    return;
  }

  console.log("\n1. Переход витрины на базу:");
  const source = copy(SOURCE, "source");
  const sourceSwitched = marker(source) === 1;
  if (sourceSwitched) console.log("  (источник уже переключён — сверяется как есть, переход повторно не идёт)");
  const local = checkHandoff(sourceSwitched ? "источник (уже переключён)" : "источник", source);
  // Как на сервере: этап 8 без витрины, возможностей и «Ключевых услуг»
  const server = copy(local, "server");
  beforeShowcase(server);
  const serverBefore = copy(server, "server-before");
  checkHandoff("база «как на сервере»", server);
  const freshPath = path.join(WORK_DIR, "fresh", "data", "hotel.db");
  const made = init(freshPath);
  check("новая база: первый запуск без ошибок", made.code === 0, made.out.slice(-300));
  checkHandoff("новая база", freshPath, "fresh");

  checkOwnerRename(serverBefore);
  await checkParallel(serverBefore);
  checkRefusals(serverBefore);
  checkMarker(server);
  checkEditor(server);
  checkSharedMedia(serverBefore);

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
