import { spawn, spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { servicePublicMigration } from "@/config/service-public-migration";
import { siteConfig } from "@/config/site.config";

/**
 * Перенос услуг в единую модель (шаг C2, lib/db/servicePublicHandoff.ts) на копиях.
 *
 *   npm run check:service-model                                   # источник — data/hotel.db
 *   DATABASE_PATH=/путь/base.db npm run check:service-model       # другая существующая база
 *   SERVER_LIKE_DB=/путь/server.db npm run check:service-model    # ещё и база «как на сервере»
 *
 * Проверяет:
 * 1. новая база, копия источника и (если задана) база «как на сервере» приходят к одной модели:
 *    id, названия, показ, представление, категория и место в ней, порядок ключевых, статус,
 *    текст карточки, факты, фото с подписью, соответствие «возможность → услуга» в метке;
 * 2. модель — ровно утверждённая карта (ожидания ниже записаны явно, а не выведены из кода);
 * 3. прежнее не меняется: hotel_amenities, showcase_placements, связи фото, все прежние колонки
 *    прежних услуг (цена, способ расчёта, «предлагается», порядок в форме, updated_at);
 * 4. повторные открытия ничего не пишут;
 * 5. восемь первых открытий разом — один перенос, одна метка, без дублей;
 * 6. отказ (неизвестный факт, возможность без карты, одна ключевая) — без следов: ни услуг, ни
 *    фактов, ни метки;
 * 7. удаление: услугу, которую упоминает «Сервис и забота» на главной (блок конфига), удалить
 *    нельзя; услугу из возможности отеля, которая была только в списке «Ещё для вашего комфорта»
 *    (его с шага C5 ведёт админка), и новую услугу владельца — можно.
 *
 * РАБОЧАЯ БАЗА ТОЛЬКО ЧИТАЕТСЯ: копия снимается через backup() во временную папку ОС, база
 * поднимается в дочернем процессе `scripts/ensure-admin.ts` — настоящим перезапуском. Писем нет.
 * Падение — код 1.
 */

const SOURCE = path.resolve(process.env.DATABASE_PATH ?? path.join("data", "hotel.db"));
const SERVER_LIKE = process.env.SERVER_LIKE_DB ? path.resolve(process.env.SERVER_LIKE_DB) : null;
const WORK_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "panorama-service-model-"));
const TSX = path.join(process.cwd(), "node_modules", ".bin", "tsx");
const MARKER = "service_public_model";

const failures: string[] = [];
function check(name: string, ok: boolean, detail = ""): void {
  console.log(`  ${ok ? "✓" : "✗"} ${name}${ok || !detail ? "" : ` — ${detail}`}`);
  if (!ok) failures.push(name);
}

function env(dbPath: string, admin: boolean): NodeJS.ProcessEnv {
  return {
    ...process.env,
    DATABASE_PATH: dbPath,
    ADMIN_EMAIL: admin ? "service-model-check@example.com" : "",
    ADMIN_PASSWORD: admin ? randomBytes(12).toString("hex") : "",
  };
}

function init(dbPath: string, admin = false): { code: number; out: string } {
  const r = spawnSync(TSX, ["scripts/ensure-admin.ts"], { encoding: "utf-8", env: env(dbPath, admin) });
  return { code: r.status ?? 1, out: `${r.stdout ?? ""}${r.stderr ?? ""}`.trim() };
}

function initAsync(dbPath: string, admin = false): Promise<{ code: number; out: string }> {
  return new Promise((resolve) => {
    const child = spawn(TSX, ["scripts/ensure-admin.ts"], { env: env(dbPath, admin) });
    let out = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (out += d));
    child.on("close", (code) => resolve({ code: code ?? 1, out: out.trim() }));
  });
}

function read<T>(dbPath: string, fn: (db: Database.Database) => T): T {
  const db = new Database(dbPath, { readonly: true, fileMustExist: true });
  try {
    return fn(db);
  } finally {
    db.close();
  }
}

function write(dbPath: string, sql: string): void {
  const db = new Database(dbPath);
  try {
    db.exec(sql);
  } finally {
    db.close();
  }
}

async function copyOf(source: string, name: string): Promise<string> {
  const target = path.join(WORK_DIR, name, "hotel.db");
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const db = new Database(source, { readonly: true, fileMustExist: true });
  try {
    await db.backup(target);
  } finally {
    db.close();
  }
  return target;
}

function freshPath(name: string): string {
  const target = path.join(WORK_DIR, name, "data", "hotel.db");
  fs.mkdirSync(path.dirname(target), { recursive: true });
  return target;
}

function digest(value: unknown): string {
  return createHash("sha1").update(JSON.stringify(value)).digest("hex");
}

/** Все таблицы и строки — отпечатком; `except` — таблицы, которые не сравниваются */
function fingerprint(dbPath: string, except: string[] = []): string {
  return read(dbPath, (db) => {
    const tables = (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all() as { name: string }[])
      .map((t) => t.name)
      .filter((t) => !except.includes(t));
    return digest(tables.map((t) => [t, db.prepare(`SELECT * FROM "${t}" ORDER BY rowid`).raw().all()]));
  });
}

const MAPPED = new Set(servicePublicMigration.amenityServices.map((m) => m.serviceId));

type ModelService = Record<string, unknown> & { facts: unknown[][]; images: unknown[][] };

/**
 * Публичная модель базы — то, что должно совпасть у всех баз. Ядро прежних услуг (цена, способ
 * расчёта, порядок в форме) сюда не входит: владелец меняет его в админке, и у разных баз оно
 * законно разное. Из него — только «предлагается»: от него зависит «Стоимость» у ключевой
 */
function publicModel(dbPath: string) {
  return read(dbPath, (db) => {
    const rows = db
      .prepare(
        `SELECT id, name, description, price, unit, is_active, display_name, detail_description, card_status,
           public_visible, representation, key_sort_order, category_key, category_sort_order,
           popup_enabled, popup_description, popup_action
         FROM services WHERE public_visible = 1 OR representation IS NOT NULL OR id LIKE 'svc_amenity_%' ORDER BY id`
      )
      .all() as Record<string, unknown>[];
    const facts = db.prepare("SELECT fact_key, value, sort_order FROM service_facts WHERE service_id = ? ORDER BY sort_order").raw();
    const images = db
      .prepare("SELECT m.path, l.alt, l.sort_order FROM service_media l JOIN media m ON m.id = l.media_id WHERE l.service_id = ? ORDER BY l.sort_order")
      .raw();
    const services = rows.map((row): ModelService => {
      const migrated = MAPPED.has(String(row.id));
      const { description, price, unit, ...rest } = row;
      return {
        ...rest,
        // У прежних услуг короткий текст, цену и способ расчёта ведёт админка — разные у баз
        ...(migrated ? { description, price, unit } : {}),
        facts: facts.all(row.id) as unknown[][],
        images: images.all(row.id) as unknown[][],
      };
    });
    const marker = db.prepare("SELECT value FROM legacy_handoff WHERE key = ?").get(MARKER) as { value: string } | undefined;
    const mapping = marker
      ? (JSON.parse(marker.value).amenityServices as { amenity: string; serviceId: string }[]).map(({ amenity, serviceId }) => [amenity, serviceId])
      : null;
    const categoryRows = (db.prepare("SELECT COUNT(*) AS n FROM service_categories").get() as { n: number }).n;
    return { services, mapping, categoryRows };
  });
}

type Model = ReturnType<typeof publicModel>;

// ── утверждённая карта (решения владельца от 10 октября 2026), записана явно ────────────────

const EXPECTED_KEYS = ["breakfast", "svc_amenity_parking", "transfer", "svc_amenity_support"];
const EXPECTED_CATEGORIES: Record<string, string[]> = {
  hotel: ["svc_amenity_wifi", "svc_amenity_cleaning", "svc_amenity_elevator", "svc_amenity_non_smoking"],
  trip: ["svc_amenity_taxi", "svc_amenity_route_help", "svc_amenity_luggage"],
  work: ["svc_amenity_workspace", "svc_amenity_printing", "svc_amenity_meeting_room", "svc_amenity_conference_hall"],
  extra: [
    "svc_amenity_extra_bed",
    "svc_amenity_baby_cot",
    "svc_amenity_laundry",
    "svc_amenity_pets",
    "svc_amenity_early_checkin",
    "svc_amenity_late_checkout",
  ],
};
const EXPECTED_FACTS: Record<string, [string, string | null][]> = {
  breakfast: [["hours", "Ежедневно 7:30–11:00"], ["price", null], ["booking", "Ранний завтрак по запросу"]],
  svc_amenity_parking: [["hours", "24/7"], ["restriction", "Количество мест ограничено"]],
  transfer: [["price", null], ["booking", "По предварительной заявке"]],
  svc_amenity_support: [["hours", "Круглосуточно"], ["availability", "На стойке и в мессенджерах"]],
};
const EXPECTED_NAMES: Record<string, string> = {
  svc_amenity_parking: "Парковка для гостей",
  svc_amenity_support: "На связи 24/7",
  // Нормализованное имя (решение владельца): «на всей территории» — уточнение пункта списка
  svc_amenity_wifi: "Быстрый Wi-Fi",
  svc_amenity_luggage: "Хранение багажа",
  svc_amenity_late_checkout: "Поздний выезд",
};
const EXPECTED_STATUS: Record<string, string> = {
  breakfast: "paid",
  svc_amenity_parking: "on_request",
  transfer: "on_request",
  svc_amenity_support: "included",
};

function checkExpected(label: string, model: Model): void {
  const byId = new Map(model.services.map((s) => [String(s.id), s]));
  const keys = model.services
    .filter((s) => s.public_visible === 1 && s.representation === "key")
    .sort((a, b) => Number(a.key_sort_order) - Number(b.key_sort_order))
    .map((s) => String(s.id));
  check(`${label}: ключевые и их порядок`, JSON.stringify(keys) === JSON.stringify(EXPECTED_KEYS), keys.join(", "));
  check(
    `${label}: порядок ключевых — 0…${EXPECTED_KEYS.length - 1}`,
    EXPECTED_KEYS.every((id, i) => byId.get(id)?.key_sort_order === i)
  );
  for (const [category, ids] of Object.entries(EXPECTED_CATEGORIES)) {
    const got = model.services
      .filter((s) => s.public_visible === 1 && s.representation === "ordinary" && s.category_key === category)
      .sort((a, b) => Number(a.category_sort_order) - Number(b.category_sort_order))
      .map((s) => String(s.id));
    check(`${label}: категория ${category} — состав и порядок`, JSON.stringify(got) === JSON.stringify(ids), got.join(", "));
  }
  const ordinary = Object.values(EXPECTED_CATEGORIES).flat();
  check(
    `${label}: обычных ${ordinary.length}, ключевых ${EXPECTED_KEYS.length}, больше никто не показан`,
    model.services.filter((s) => s.public_visible === 1).length === ordinary.length + EXPECTED_KEYS.length
  );
  check(
    `${label}: у ключевой нет категории, у обычной — порядка ключевых`,
    model.services.every((s) =>
      s.representation === "key" ? s.category_key === null && s.category_sort_order === null : s.key_sort_order === null
    )
  );
  for (const [id, facts] of Object.entries(EXPECTED_FACTS)) {
    const got = (byId.get(id)?.facts ?? []) as unknown[][];
    const ok = JSON.stringify(got.map(([k, v]) => [k, v])) === JSON.stringify(facts) && got.every((f, i) => f[2] === i);
    check(`${label}: факты ${id}`, ok, JSON.stringify(got));
  }
  check(
    `${label}: у остальных услуг фактов нет`,
    model.services.filter((s) => !(String(s.id) in EXPECTED_FACTS)).every((s) => (s.facts as unknown[]).length === 0)
  );
  for (const [id, name] of Object.entries(EXPECTED_NAMES)) {
    check(`${label}: название ${id} — «${name}»`, byId.get(id)?.name === name, String(byId.get(id)?.name));
  }
  check(
    `${label}: статусы ключевых прежние, у обычных статуса нет`,
    Object.entries(EXPECTED_STATUS).every(([id, s]) => byId.get(id)?.card_status === s) &&
      ordinary.every((id) => byId.get(id)?.card_status === null)
  );
  check(
    `${label}: у ключевых по одному фото, у обычных фото нет`,
    EXPECTED_KEYS.every((id) => (byId.get(id)?.images as unknown[]).length === 1) &&
      ordinary.every((id) => (byId.get(id)?.images as unknown[]).length === 0)
  );
  const migrated = model.services.filter((s) => MAPPED.has(String(s.id)));
  check(
    `${label}: ${MAPPED.size} услуг из возможностей отеля — не предлагаются, цена 0, разово`,
    migrated.length === MAPPED.size && migrated.every((s) => s.is_active === 0 && s.price === 0 && s.unit === "once")
  );
  check(
    `${label}: pop-up у всех выключен, без текста, действие «ничего»`,
    model.services.every((s) => s.popup_enabled === 0 && s.popup_description === null && s.popup_action === "none")
  );
  check(
    `${label}: метка с соответствием «возможность → услуга» по карте`,
    JSON.stringify(model.mapping) === JSON.stringify(servicePublicMigration.amenityServices.map((m) => [m.amenity, m.serviceId]))
  );
  check(`${label}: настройки категорий не созданы (действуют умолчания справочника)`, model.categoryRows === 0);
  check(
    `${label}: SPA не связан — «Спа и массаж» не показана и без представления`,
    !byId.has("sauna") ||
      (byId.get("sauna")!.public_visible === 0 && byId.get("sauna")!.representation === null)
  );
}

const PUBLIC_COLUMNS = ["public_visible", "representation", "category_key", "category_sort_order", "key_sort_order"];

/**
 * Прежнее, которое перенос обязан оставить как было. `cols` — колонки services, снятые до
 * открытия: на базе до шага C1 открытие законно дописывает его колонки
 */
/**
 * Строки media сравниваются по явным колонкам и только те, что были до открытия: открытие законно
 * дописывает колонки жизненного цикла и мастера загрузки (C7, M1–M2) и строки фото галерей
 * категорий (переход C7, метка room_photos). Прежние колонки прежних строк — строго как были; новые
 * nullable-колонки — отдельно (`mediaCompat`)
 */
const MEDIA_BASE = ["id", "source", "path", "alt", "focal", "created_at"];
const MEDIA_META = ["orphaned_at", "trashed_at", "width", "height", "bytes", "mime"];

interface MediaBefore {
  ids: number[];
  /** Какие из новых колонок media уже были до открытия */
  metaCols: string[];
}

function mediaBefore(dbPath: string): MediaBefore {
  return read(dbPath, (db) => {
    const have = (db.prepare("PRAGMA table_info(media)").all() as { name: string }[]).map((c) => c.name);
    return {
      ids: (db.prepare("SELECT id FROM media ORDER BY id").all() as { id: number }[]).map((r) => r.id),
      metaCols: MEDIA_META.filter((c) => have.includes(c)),
    };
  });
}

/**
 * Совместимость новых nullable-колонок media после открытия: у прежних строк колонки, которых не
 * было, пусты (значения не выдуманы); а новые строки — только фото галерей категорий (static_demo,
 * привязанные к категории) и демо-фото прежнего тизера SPA, ставшее фото первого экрана услуги (C8,
 * lib/db/serviceExpandedHandoff.ts) и фото блока «Сервис и забота» (lib/db/homeCareHandoff.ts); ничего другого переходы в media не пишут
 */
function mediaCompat(dbPath: string, before: MediaBefore): { ok: boolean; detail: string } {
  return read(dbPath, (db) => {
    const list = before.ids.join(",") || "NULL";
    const added = MEDIA_META.filter((c) => !before.metaCols.includes(c));
    const filled = added.filter(
      (c) => (db.prepare(`SELECT COUNT(*) AS n FROM media WHERE id IN (${list}) AND "${c}" IS NOT NULL`).get() as { n: number }).n > 0
    );
    const foreign = db
      .prepare(
        `SELECT id, source, path FROM media WHERE id NOT IN (${list})
           AND NOT (source = 'static_demo' AND id IN (SELECT media_id FROM room_category_media))
           AND NOT (source = 'static_demo' AND id IN (SELECT media_id FROM service_page_media WHERE slot = 'hero'))
           AND NOT (source = 'static_demo' AND id IN (SELECT media_id FROM home_care_block WHERE media_id IS NOT NULL))`
      )
      .all();
    return { ok: filled.length === 0 && foreign.length === 0, detail: JSON.stringify({ filled, foreign }) };
  });
}

function legacy(dbPath: string, cols?: string[], media?: MediaBefore) {
  return read(dbPath, (db) => {
    const m = media ?? mediaBefore(dbPath);
    const mediaIds = m.ids.join(",") || "NULL";
    const metaCols = m.metaCols.length > 0 ? m.metaCols.map((c) => `"${c}"`).join(", ") : null;
    cols ??= (db.prepare("PRAGMA table_info(services)").all() as { name: string }[])
      .map((c) => c.name)
      .filter((c) => !PUBLIC_COLUMNS.includes(c));
    const ids = (db.prepare("SELECT id FROM services WHERE id NOT LIKE 'svc_amenity_%' ORDER BY id").all() as { id: string }[]).map((r) => r.id);
    return {
      cols,
      services: digest(db.prepare(`SELECT ${cols.join(", ")} FROM services WHERE id NOT LIKE 'svc_amenity_%' ORDER BY id`).raw().all()),
      ids,
      amenities: digest(db.prepare("SELECT * FROM hotel_amenities ORDER BY id").raw().all()),
      // «Сервис и забота» (home_care) — переход home_care, отдельный от переноса услуг; колонка teaser — его же
      placements: digest(db.prepare("SELECT id, block, group_key, service_id, hotel_amenity_id, sort_order FROM showcase_placements WHERE block <> 'home_care' ORDER BY id").raw().all()),
      links: digest(db.prepare("SELECT * FROM service_media WHERE service_id NOT LIKE 'svc_amenity_%' ORDER BY service_id, media_id").raw().all()),
      media: digest(db.prepare(`SELECT ${MEDIA_BASE.join(", ")} FROM media WHERE id IN (${mediaIds}) ORDER BY id`).raw().all()),
      mediaMeta: metaCols ? digest(db.prepare(`SELECT id, ${metaCols} FROM media WHERE id IN (${mediaIds}) ORDER BY id`).raw().all()) : "",
      bookings: digest(db.prepare("SELECT * FROM bookings ORDER BY id").raw().all()),
    };
  });
}

function switched(dbPath: string): boolean {
  return read(dbPath, (db) => db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'legacy_handoff'").get() !== undefined &&
    db.prepare("SELECT 1 FROM legacy_handoff WHERE key = ?").get(MARKER) !== undefined);
}

/** Копия источника без переноса: снять метку и всё, что он записал (для копий уже перенесённых баз) */
function unmigrate(dbPath: string): void {
  write(
    dbPath,
    `DELETE FROM legacy_handoff WHERE key = '${MARKER}';
     DELETE FROM service_facts;
     DELETE FROM service_media WHERE service_id LIKE 'svc_amenity_%';
     DELETE FROM services WHERE id LIKE 'svc_amenity_%';
     UPDATE services SET public_visible = 0, representation = NULL, key_sort_order = NULL, category_key = NULL, category_sort_order = NULL;`
  );
}

function runChild(dbPath: string, code: string): string {
  const r = spawnSync(TSX, ["-e", code], { encoding: "utf-8", env: env(dbPath, false) });
  return `${r.stdout ?? ""}`.trim() || `${r.stderr ?? ""}`.trim();
}

async function main() {
  if (!fs.existsSync(SOURCE)) {
    console.error(`Нет базы ${SOURCE}. Нужна существующая база: npm run db:seed или DATABASE_PATH на неё.`);
    process.exitCode = 1;
    return;
  }
  console.log(`Источник: ${SOURCE}${SERVER_LIKE ? `\nБаза «как на сервере»: ${SERVER_LIKE}` : ""}\nКопии: ${WORK_DIR}`);

  // ── 1–2. три базы ──
  console.log("\nНовая база:");
  const fresh = freshPath("fresh");
  const f = init(fresh, true);
  check("первый запуск без ошибок", f.code === 0, f.out);
  const freshModel = publicModel(fresh);
  checkExpected("новая", freshModel);
  check(
    `новая: услуг из конфига ${siteConfig.services.length} + из возможностей ${MAPPED.size}`,
    read(fresh, (db) => (db.prepare("SELECT COUNT(*) AS n FROM services").get() as { n: number }).n) === siteConfig.services.length + MAPPED.size
  );

  const sources: [string, string][] = [["копия источника", SOURCE]];
  if (SERVER_LIKE) sources.push(["«как на сервере»", SERVER_LIKE]);
  for (const [label, source] of sources) {
    console.log(`\n${label[0]!.toUpperCase()}${label.slice(1)}:`);
    const copy = await copyOf(source, label === "копия источника" ? "source" : "server");
    // Уже перенесённая база (после npm run dev) — вернуть её к состоянию до переноса
    if (switched(copy)) {
      unmigrate(copy);
      console.log("  (источник уже перенесён — копия возвращена к состоянию до переноса)");
    }
    // База без этапа 9 сначала проходит прежние переходы: снимок «до» — после них, перед переносом
    const preUpgrade = read(copy, (db) => db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'legacy_handoff'").get() !== undefined &&
      db.prepare("SELECT 1 FROM legacy_handoff WHERE key = 'service_showcase'").get() !== undefined);
    let before: ReturnType<typeof legacy> | null = null;
    const mediaWas = mediaBefore(copy);
    if (preUpgrade) before = legacy(copy, undefined, mediaWas);
    const r = init(copy);
    check(`${label}: открытие без ошибок`, r.code === 0, r.out);
    if (r.code !== 0) continue;
    const model = publicModel(copy);
    checkExpected(label, model);
    check(`${label}: модель та же, что у новой базы`, digest(model) === digest(freshModel), firstDiff(model, freshModel));
    if (before) {
      const after = legacy(copy, before.cols, mediaWas);
      for (const key of Object.keys(before) as (keyof typeof before)[]) {
        check(`${label}: прежнее не изменилось — ${key}`, JSON.stringify(after[key]) === JSON.stringify(before[key]));
      }
      const compat = mediaCompat(copy, mediaWas);
      check(`${label}: новые колонки media у прежних строк пусты, новые строки — только фото галерей`, compat.ok, compat.detail);
    } else {
      console.log("  (источник до этапа 9: прежние данные сверяет npm run check:schema)");
    }

    // ── 4. повтор ──
    const settled = fingerprint(copy);
    for (const attempt of [2, 3]) {
      const again = init(copy);
      check(`${label}: открытие ${attempt} без ошибок и без записи`, again.code === 0 && fingerprint(copy) === settled, again.out);
    }
  }

  // ── 5. разом ──
  console.log("\nВосемь первых открытий разом:");
  const parallelFresh = freshPath("parallel");
  const runs = await Promise.all(Array.from({ length: 8 }, () => initAsync(parallelFresh, true)));
  check("новая база: все восемь без ошибок", runs.every((r) => r.code === 0), runs.map((r) => r.out).join("\n"));
  check("новая база: перенос записан один раз", runs.filter((r) => r.out.includes("[service-model]")).length === 1);
  check("новая база: модель та же", digest(publicModel(parallelFresh)) === digest(freshModel));
  const parallelSource = await copyOf(SOURCE, "parallel-source");
  if (switched(parallelSource)) unmigrate(parallelSource);
  const runs2 = await Promise.all(Array.from({ length: 8 }, () => initAsync(parallelSource)));
  check("копия источника: все восемь без ошибок", runs2.every((r) => r.code === 0), runs2.map((r) => r.out).join("\n"));
  check("копия источника: перенос записан один раз", runs2.filter((r) => r.out.includes("[service-model]")).length === 1);
  check(
    "копия источника: одна метка, без дублей услуг и фактов",
    read(parallelSource, (db) =>
      (db.prepare("SELECT COUNT(*) AS n FROM legacy_handoff WHERE key = ?").get(MARKER) as { n: number }).n === 1 &&
      (db.prepare("SELECT COUNT(*) AS n FROM services WHERE id LIKE 'svc_amenity_%'").get() as { n: number }).n === MAPPED.size
    )
  );
  check("копия источника: модель та же", digest(publicModel(parallelSource)) === digest(freshModel));

  // ── 6. отказы ──
  console.log("\nОтказ — без следов:");
  const refusals: [string, string][] = [
    ["неизвестный короткий факт", `UPDATE services SET details = '["Неизвестный факт"]' WHERE id = 'transfer'`],
    ["возможность без карты", `INSERT INTO hotel_amenities (name) VALUES ('Новая возможность')`],
    ["примечание у карточки", `UPDATE services SET note = 'Примечание' WHERE id = 'breakfast'`],
    ["одна ключевая", `DELETE FROM showcase_placements WHERE block = 'services_featured' AND service_id IS NULL OR (block = 'services_featured' AND service_id = 'transfer')`],
  ];
  for (const [name, sql] of refusals) {
    const copy = await copyOf(SOURCE, `refuse-${name.replace(/\s+/g, "-")}`);
    if (switched(copy)) unmigrate(copy);
    write(copy, sql);
    const mediaAll = mediaBefore(copy);
    const beforeAll = legacy(copy, undefined, mediaAll);
    const r = init(copy);
    check(`${name}: открытие отказывает с причиной`, r.code !== 0 && r.out.includes("перенос услуг в единую модель остановлен"), r.out.slice(0, 300));
    // Миграции схемы до перехода законно применены (их фиксирует своя транзакция); перенос — нет
    const traces = read(copy, (db) => ({
      marker: db.prepare("SELECT 1 FROM legacy_handoff WHERE key = ?").get(MARKER) !== undefined,
      services: (db.prepare("SELECT COUNT(*) AS n FROM services WHERE id LIKE 'svc_amenity_%'").get() as { n: number }).n,
      facts: (db.prepare("SELECT COUNT(*) AS n FROM service_facts").get() as { n: number }).n,
      shown: (db.prepare(`SELECT COUNT(*) AS n FROM services WHERE ${PUBLIC_COLUMNS.map((c) => (c === "public_visible" ? "public_visible <> 0" : `${c} IS NOT NULL`)).join(" OR ")}`).get() as { n: number }).n,
    }));
    check(
      `${name}: ни метки, ни новых услуг, ни фактов, ни публичных полей, прежнее как было`,
      !traces.marker && traces.services === 0 && traces.facts === 0 && traces.shown === 0 &&
        JSON.stringify(legacy(copy, beforeAll.cols, mediaAll)) === JSON.stringify(beforeAll) &&
        mediaCompat(copy, mediaAll).ok,
      JSON.stringify(traces)
    );
  }

  // ── 6а. потерянная метка ──
  console.log("\nМетка потеряна (строки legacy_handoff удалены руками):");
  const dropMarker = `DELETE FROM legacy_handoff WHERE key = '${MARKER}';`;
  const lost = await copyOf(fresh, "lost-marker");
  // Правка поля, которым перенос не владеет (короткий текст, цена прежней услуги), — не помеха
  write(
    lost,
    `${dropMarker} UPDATE services SET description = 'Своё описание' WHERE id = 'svc_amenity_laundry';
     UPDATE services SET price = price + 100 WHERE id = 'breakfast';`
  );
  const lostBefore = fingerprint(lost, ["legacy_handoff"]);
  const restored = init(lost);
  check("модель совпадает с картой — открытие без ошибок, метка возвращена", restored.code === 0 && switched(lost), restored.out);
  check("и ничего, кроме метки, не записано (правки владельца на месте)", fingerprint(lost, ["legacy_handoff"]) === lostBefore);

  // Расхождение с картой по тому, чем владеет перенос, — отказ без записи
  const tampered: [string, string][] = [
    ["нет одной услуги из карты", `DELETE FROM services WHERE id = 'svc_amenity_laundry'`],
    ["у обычной другая категория", `UPDATE services SET category_key = 'work' WHERE id = 'svc_amenity_wifi'`],
    [
      "переставлены ключевые",
      `UPDATE services SET key_sort_order = CASE id WHEN 'breakfast' THEN 1 WHEN 'svc_amenity_parking' THEN 0 ELSE key_sort_order END
       WHERE id IN ('breakfast', 'svc_amenity_parking')`,
    ],
    ["изменён факт переноса", `UPDATE service_facts SET value = 'Мест много' WHERE service_id = 'svc_amenity_parking' AND fact_key = 'restriction'`],
    ["другое название услуги из карты", `UPDATE services SET name = 'Wi-Fi' WHERE id = 'svc_amenity_wifi'`],
    ["скрыта показанная услуга", `UPDATE services SET public_visible = 0 WHERE id = 'svc_amenity_laundry'`],
    ["снято фото ключевой из возможности", `DELETE FROM service_media WHERE service_id = 'svc_amenity_support'`],
    ["лишний факт", `INSERT INTO service_facts (service_id, fact_key, value, sort_order) VALUES ('svc_amenity_elevator', 'hours', '24/7', 0)`],
  ];
  for (const [name, sql] of tampered) {
    const copy = await copyOf(fresh, `tampered-${name.replace(/\s+/g, "-")}`);
    write(copy, `${dropMarker} ${sql};`);
    const before = fingerprint(copy);
    const r = init(copy);
    check(
      `${name}: отказ, метка не возвращена, база не тронута`,
      r.code !== 0 && r.out.includes("метку не восстанавливаю") && !switched(copy) && fingerprint(copy) === before,
      r.out.slice(0, 400)
    );
  }

  // ── 7. удаление ──
  console.log("\nУдаление (на копии новой базы):");
  const del = await copyOf(fresh, "delete");
  const lift = runChild(del, `import { deleteService } from "./lib/db/services"; console.log(deleteService("svc_amenity_elevator"))`);
  check("услугу из возможности отеля, бывшую только в списке «Ещё для вашего комфорта», удалить можно (шаг C5)", lift === "ok", lift);
  const wifi = runChild(del, `import { deleteService } from "./lib/db/services"; console.log(deleteService("svc_amenity_wifi"))`);
  check("обычную, которую упоминает «Сервис и забота» на главной, удалить нельзя", wifi === "on_home", wifi);
  const parking = runChild(del, `import { deleteService } from "./lib/db/services"; console.log(deleteService("svc_amenity_parking"))`);
  check("ключевую из возможности отеля удалить нельзя", parking === "on_home", parking);
  const own = runChild(
    del,
    `import { createService, deleteService } from "./lib/db/services"; const s = createService({ name: "Своя", description: "", price: 0, unit: "once" }); console.log(deleteService(s.id))`
  );
  check("новую услугу владельца удалить можно", own === "ok", own);

  console.log(failures.length === 0 ? "\nВсё в порядке." : `\nПРОВАЛ (${failures.length}). Временная папка оставлена: ${WORK_DIR}`);
  if (failures.length === 0) fs.rmSync(WORK_DIR, { recursive: true, force: true });
  else process.exitCode = 1;
}

/** Первое расхождение моделей — для сообщения */
function firstDiff(a: Model, b: Model): string {
  const left = new Map(a.services.map((s) => [String(s.id), JSON.stringify(s)]));
  const right = new Map(b.services.map((s) => [String(s.id), JSON.stringify(s)]));
  for (const id of new Set([...left.keys(), ...right.keys()])) {
    if (left.get(id) !== right.get(id)) return `${id}: ${left.get(id) ?? "нет"} ≠ ${right.get(id) ?? "нет"}`;
  }
  return JSON.stringify(a.mapping) !== JSON.stringify(b.mapping) ? "соответствие в метке" : "настройки категорий";
}

void main();
