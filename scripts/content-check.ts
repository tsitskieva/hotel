import { spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import Database from "better-sqlite3";
import { BootstrapRefusal, deriveModel, readLegacy, sameText, type ContentSources } from "@/lib/contentBootstrap/derive";
import { dumpModel, type ModelDump } from "@/lib/contentBootstrap/dump";
import { configSources } from "@/lib/contentBootstrap/sources";
import { PARTS, runSync, type Part } from "@/lib/contentBootstrap/sync";
import type { ContentDecisions, CoverField, TextFate } from "@/lib/contentBootstrap/types";
import { handoffRoomAmenities } from "@/lib/db/roomAmenitiesHandoff";
import { handoffRoomCategories } from "@/lib/db/roomCategoriesHandoff";
import { handoffRoomFeatures } from "@/lib/db/roomFeatureHandoff";
import { RoomPhotosHandoffRefusal, handoffRoomPhotos } from "@/lib/db/roomPhotosHandoff";
import { ShowcaseHandoffRefusal, handoffServiceShowcase } from "@/lib/db/serviceShowcaseHandoff";
import { MEDIA_REFERENCES, unreferencedMediaSql } from "@/lib/db/mediaReferences";
import { migratedAmenityServiceIds } from "@/lib/db/servicePublicHandoff";
import type { ResolvedRoom, Room } from "@/types";

/** Услуги, которыми перенос в единую модель (шаг C2) делает возможности отеля */
const MIGRATED_AMENITY_SERVICES = migratedAmenityServiceIds();

/**
 * Перенос текущего отеля в новую модель (задача 20, этап 4): `npm run content:bootstrap`.
 *
 *   npm run check:content                                # источник — data/hotel.db
 *   DATABASE_PATH=/путь/base.db npm run check:content    # другая существующая база
 *
 * Ядро категорий номеров с этапа 5, каталог удобств номеров с этапа 7, «Главное в номере» с
 * этапа 8, витрина услуг, возможности отеля и «Ключевые услуги» с этапа 9, фото категорий с C7 не
 * часть команды: их создаёт и переключает открытие базы (lib/db/roomCategoriesHandoff.ts,
 * lib/db/roomAmenitiesHandoff.ts, lib/db/roomFeatureHandoff.ts — своя проверка npm run
 * check:rooms; lib/db/serviceShowcaseHandoff.ts — npm run check:services; lib/db/roomPhotosHandoff.ts
 * — npm run check:room-media), дальше их ведёт админка. Здесь база «до переноса» — переключённая
 * база без данных оставшейся части (размещения «Сервиса и заботы»), а всё остальное — ядро
 * категорий с колонками блока, каталог удобств, галереи категорий, услуги целиком с витриной, их
 * фото, возможности отеля, «Ключевые услуги» и строки media — то, что часть обязана не трогать.
 * Обратная сборка сверяет с конфигом всю модель — и то, что положил переход, и то, что команда.
 * Отказы проверяются по всей цепочке «переходы → команда»: противоречие останавливает её до
 * первой записи.
 *
 * Проверяет, на копиях во временной папке ОС (РАБОЧАЯ БАЗА ТОЛЬКО ЧИТАЕТСЯ):
 * 1. обратная сборка: из новой модели собираются номера, «Ключевые услуги», список и «Сервис и
 *    забота» и сравниваются с runtime (getRooms) и конфигом — поля, действующие цены,
 *    порядок фото и размещений, alt, id; каждая строка источника либо хранится, либо
 *    её смысл лежит в заявленных решением полях; услуга и возможность отеля не дублируются;
 * 2. прежние данные (все прежние таблицы, основные колонки services, ядро категорий и каталог
 *    удобств с выбором в категориях) не меняются, а runtime (номера, услуги) отвечает так же,
 *    как до переноса;
 * 3. повтор — ноль изменений; `--check`, `--report` и запуск без `--apply` ничего не пишут;
 *    частей `rooms`, `room_amenities`, `room_feature`, `room_photos`, `service_showcase`,
 *    `hotel_amenities`, `placements_featured` нет; правки владельца в каталоге удобств, витрине и
 *    галереях команда не трогает;
 * 4. база с правками администратора: перенос их не трогает;
 * 5. новая база (db:ensure-admin на пустой папке);
 * 6. грязные состояния и частичный перенос сходятся к чистому результату;
 * 7. независимость частей: «переключённую» часть остальные не трогают и не воссоздают;
 *    одна часть не меняет данных других и ядра категорий;
 * 8. другой отель: другие числа категорий, фото, карточек, групп и пунктов;
 * 9. недопустимые источники — отказ без единой записи;
 * 10. чувствительность: каждая намеренная порча новой модели ловится обратной сборкой;
 * 11. общие строки media у «Главного в номере» и галереи категории: база этапа 4, где блок и
 *    галерея уже делят строку, и новая база, где строку первым создаёт переход блока, — переход
 *    фото (C7) её переиспользует, не меняет, не удаляет и не дублирует, а команда не трогает;
 *    проверка чувствительна к удалению, правке и дублю строки.
 *
 * Чисел текущего набора проверка не знает: всё сверяется с источниками. Падение — код 1.
 * Обязательна при правке lib/contentBootstrap/**, config/content-bootstrap.ts, блоков витрины
 * и номеров в site.config.ts, пока команда существует.
 */

/** Таблицы, которые пишет команда (частью строк); остальное — переходы и админка. Media команда с C7 не пишет вовсе */
const PART_TABLES = ["showcase_placements"];
/**
 * Размещения, которые пишет команда; «Ключевые услуги» с этапа 9 — переход и админка, список «Ещё
 * для вашего комфорта» с шага C5 — единая модель услуг (строк блока команда больше не пишет:
 * они попадают в «прежнее», и проверка видит, если команда их создаст)
 */
const PART_BLOCKS = "('home_care')";

const SOURCE = path.resolve(process.env.DATABASE_PATH ?? path.join("data", "hotel.db"));
const WORK_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "panorama-content-check-"));
const TSX = path.join(process.cwd(), "node_modules", ".bin", "tsx");
const PUBLIC = path.join(process.cwd(), "public");

const failures: string[] = [];

function check(name: string, ok: boolean, detail = ""): void {
  console.log(`  ${ok ? "✓" : "✗"} ${name}${ok || !detail ? "" : ` — ${detail}`}`);
  if (!ok) failures.push(detail ? `${name}: ${detail}` : name);
}

let copies = 0;
async function clone(from: string, label: string): Promise<string> {
  const to = path.join(WORK_DIR, `${String(++copies).padStart(2, "0")}-${label}.db`);
  const db = new Database(from, { readonly: true, fileMustExist: true });
  try {
    await db.backup(to);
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

function sha(file: string): string {
  return createHash("sha1").update(fs.readFileSync(file)).digest("hex");
}

/** Отпечаток строк таблицы по колонкам, в порядке rowid */
function digestTable(db: Database.Database, table: string, cols?: string[]): string {
  const list = (cols ?? (db.prepare(`PRAGMA table_info("${table}")`).all() as { name: string }[]).map((c) => c.name))
    .map((c) => `"${c}"`)
    .join(", ");
  const rows = db.prepare(`SELECT ${list} FROM "${table}" ORDER BY rowid`).raw().all();
  return createHash("sha1").update(JSON.stringify(rows)).digest("hex");
}

function tableNames(db: Database.Database): string[] {
  return (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all() as { name: string }[]).map(
    (t) => t.name
  );
}

/**
 * Колонки категорий, которые ведут переключения и админка, а части команды не пишут: ядро и с
 * этапа 8 — «Главное в номере»
 */
const CATEGORY_CORE = [
  "id", "slug", "status", "is_active", "published_at", "name", "description", "long_description", "additional_note",
  "tagline", "story_heading", "capacity", "area", "layout_detail", "layout_label", "highlight", "signature_value",
  "signature_label", "context_label", "key_features", "catalog_group", "sort_priority", "price_per_night", "units_count",
  "sort_order", "created_at", "updated_at",
  "feature_enabled", "feature_eyebrow", "feature_heading", "feature_text", "feature_media_id",
];

/**
 * Всё, что ведётся не командой: прежние таблицы, ядро категорий, галереи, услуги целиком с
 * витриной и фото карточек, возможности отеля, «Ключевые услуги», строки media целиком, объекты схемы
 */
function legacyDigest(db: Database.Database): string {
  const parts: [string, string][] = [["room_categories", digestTable(db, "room_categories", CATEGORY_CORE)]];
  for (const table of tableNames(db)) {
    if (table === "room_categories" || PART_TABLES.includes(table)) continue;
    if (table === "sqlite_sequence") {
      const rows = (db.prepare("SELECT name, seq FROM sqlite_sequence ORDER BY name").all() as { name: string }[]).filter(
        (r) => !PART_TABLES.includes(r.name)
      );
      parts.push([table, JSON.stringify(rows)]);
    } else parts.push([table, digestTable(db, table)]);
  }
  parts.push(["showcase_placements", JSON.stringify(db.prepare(`SELECT * FROM showcase_placements WHERE block NOT IN ${PART_BLOCKS} ORDER BY id`).all())]);
  parts.push(["media", JSON.stringify(db.prepare("SELECT * FROM media ORDER BY id").all())]);
  const schema = db.prepare("SELECT type, name, sql FROM sqlite_master ORDER BY type, name").all();
  return createHash("sha1").update(JSON.stringify({ parts, schema })).digest("hex");
}

/** Вся база: каждая строка каждой таблицы */
function fullDigest(db: Database.Database): string {
  return createHash("sha1")
    .update(JSON.stringify(tableNames(db).map((t) => [t, digestTable(db, t)])))
    .digest("hex");
}

function init(dbPath: string, admin: boolean): { code: number; stderr: string } {
  const result = spawnSync(TSX, ["scripts/ensure-admin.ts"], {
    encoding: "utf-8",
    env: {
      ...process.env,
      DATABASE_PATH: dbPath,
      ADMIN_EMAIL: admin ? "content-check@example.com" : "",
      ADMIN_PASSWORD: admin ? randomBytes(12).toString("hex") : "",
    },
  });
  return { code: result.status ?? 1, stderr: (result.stderr ?? "").trim() };
}

interface RuntimeView {
  rooms: ResolvedRoom[];
  activeRooms: string[];
  services: unknown[];
  activeServices: string[];
}

/** Что отвечает runtime на этой базе — тем самым кодом, что у сайта */
function runtime(dbPath: string): RuntimeView {
  const code = `Promise.all([import("@/lib/rooms"), import("@/lib/db/services")]).then(([r, s]) =>
    process.stdout.write("\\n" + JSON.stringify({ rooms: r.getRooms(), activeRooms: r.getActiveRooms().map((x) => x.id),
      services: s.listServices(), activeServices: s.listActiveServices().map((x) => x.id) })))`;
  const result = spawnSync(TSX, ["-e", code], { encoding: "utf-8", env: { ...process.env, DATABASE_PATH: dbPath } });
  if (result.status !== 0) throw new Error(`runtime не ответил: ${result.stderr}`);
  return JSON.parse(result.stdout.trim().split("\n").pop()!) as RuntimeView;
}

/**
 * База «по умолчанию» для команды — одноразовая приманка во временной папке, а не рабочая:
 * если разбор аргументов когда-нибудь снова начнёт терять --db, запись уйдёт в неё.
 */
let decoy = "";

function cli(args: string[]): { code: number; out: string } {
  if (!decoy) throw new Error("приманка для DATABASE_PATH не подготовлена");
  const result = spawnSync(TSX, ["scripts/content-bootstrap.ts", ...args], {
    encoding: "utf-8",
    env: { ...process.env, DATABASE_PATH: decoy },
  });
  return { code: result.status ?? 1, out: `${result.stdout}${result.stderr}` };
}

interface LegacyOverride {
  pricePerNight: number | null;
  description: string | null;
  isActive: boolean;
}

function readOverrides(db: Database.Database): Map<string, LegacyOverride> {
  const rows = db.prepare("SELECT room_id, price_per_night, description, is_active FROM room_overrides").all() as {
    room_id: string;
    price_per_night: number | null;
    description: string | null;
    is_active: number;
  }[];
  return new Map(
    rows.map((r) => [r.room_id, { pricePerNight: r.price_per_night, description: r.description, isActive: Boolean(r.is_active) }])
  );
}

/**
 * Что показывал сайт до этапа 5 для этого конфига и правок (выражение старого lib/rooms.ts) —
 * независимая сверка того, что переключение перенесло ядро без потерь
 */
/**
 * Номер без данных, которые сайт до этапа 5 не знал: характеристик и удобств карточки (задача 11)
 * и старых полей, которые сайт больше не читает, — для сверки «то же, что показывал сайт»
 */
const NOT_PRE_STAGE5 = ["cardSpecs", "amenities", "area", "layoutDetail", "layoutLabel", "signature", "photos"];
function preStage5View(rooms: ResolvedRoom[]): unknown[] {
  return rooms.map((room) => Object.fromEntries(Object.entries(room).filter(([key]) => !NOT_PRE_STAGE5.includes(key))));
}

function legacyRooms(rooms: Room[], overrides: Map<string, LegacyOverride>): ResolvedRoom[] {
  return rooms.map((room) => {
    const o = overrides.get(room.id);
    return {
      ...room,
      slug: room.id,
      pricePerNight: o?.pricePerNight ?? room.pricePerNight,
      description: o?.description ?? room.description,
      isActive: o?.isActive ?? true,
      hasPhotos: true,
      photos: [],
      // Карточку номера перенос не читает: её данные — только из базы
      cardSpecs: [],
      amenities: [],
    };
  });
}

/** Номера, как их покажет сайт с этим конфигом: ядро — из базы, остальное — из конфига */
function roomsOf(db: Database.Database, rooms: Room[]): ResolvedRoom[] {
  return rooms.map((room) => {
    const row = db.prepare("SELECT slug, price_per_night, description, is_active FROM room_categories WHERE id = ?").get(room.id) as
      | { slug: string; price_per_night: number; description: string; is_active: number }
      | undefined;
    return {
      ...room,
      slug: row?.slug ?? room.id,
      pricePerNight: row?.price_per_night ?? room.pricePerNight,
      description: row?.description ?? room.description,
      isActive: row ? row.is_active === 1 : true,
      hasPhotos: true,
      photos: [],
      cardSpecs: [],
      amenities: [],
    };
  });
}

/** Ядро категорий без колонок частей — для сравнения «части его не трогают» */
function coreOf(d: ModelDump): unknown {
  return d.categories.map((c) => Object.fromEntries(CATEGORY_CORE.map((k) => [k, c[k]])));
}

/**
 * Сбросить новую модель до состояния «переключено, оставшихся частей нет»: размещения «Сервиса и
 * заботы» удаляются; всё, что положили переходы (ядро, удобства, блок, галереи, витрина,
 * возможности, «Ключевые услуги» и их строки media), остаётся
 */
function stripParts(db: Database.Database): void {
  db.exec(`DELETE FROM showcase_placements WHERE block IN ${PART_BLOCKS}`);
}

const FEATURE_MEDIA = "SELECT feature_media_id FROM room_categories WHERE feature_media_id IS NOT NULL";
/**
 * Строки media всех мест реестра, кроме галерей категорий: фото блока, карточек услуг, возможностей
 * отеля и мест расширенной услуги (C8: страница — в том числе первый экран услуги прежнего тизера
 * SPA, lib/db/serviceExpandedHandoff.ts, — и пункты «Что входит»)
 */
const NON_GALLERY_MEDIA = MEDIA_REFERENCES.filter(({ table }) => table !== "room_category_media")
  .map(({ table, column }) => `SELECT "${column}" FROM "${table}" WHERE "${column}" IS NOT NULL`)
  .join(" UNION ");
/** Строки media всех переходов: те же и галереи категорий (C7) */
const HANDOFF_MEDIA = `${NON_GALLERY_MEDIA} UNION SELECT media_id FROM room_category_media`;

/**
 * Вернуть базу к состоянию до перехода витрины (этап 9): витрина, фото карточек, возможности,
 * размещения и метка удалены — как на сервере до выкладки этапа 9
 */
function beforeShowcase(db: Database.Database): void {
  // Остаются изображения всех мест реестра, кроме сбрасываемых витрины и возможностей: блок, галереи
  // и места расширенной услуги (C8: страница и пункты «Что входит») переход этапа 9 не создавал
  const kept = MEDIA_REFERENCES.filter(({ table }) => table !== "service_media" && table !== "hotel_amenities")
    .map(({ table, column }) => `AND id NOT IN (SELECT "${column}" FROM "${table}" WHERE "${column}" IS NOT NULL)`)
    .join(" ");
  db.exec(`DELETE FROM showcase_placements; DELETE FROM service_media; DELETE FROM hotel_amenities;
    UPDATE services SET display_name = NULL, detail_description = NULL, card_status = NULL, schedule = NULL, details = '[]', note = NULL;
    DELETE FROM media WHERE 1 = 1 ${kept};
    DELETE FROM legacy_handoff WHERE key = 'service_showcase';`);
}

/** Новая база другого отеля: всё, что ведут переходы, переключено из его конфига; части команды нет */
function switchedFor(dbPath: string, sources: ContentSources): void {
  withDb(dbPath, (db) => {
    stripParts(db);
    beforeShowcase(db);
    db.exec("DELETE FROM room_category_amenities; DELETE FROM amenities; DELETE FROM room_categories; DELETE FROM service_page_media; DELETE FROM media; DELETE FROM legacy_handoff");
    handoffRoomCategories(db, sources.rooms);
    handoffRoomAmenities(db, sources.rooms);
    handoffRoomFeatures(db, sources.rooms);
    handoffRoomPhotos(db, sources);
    handoffServiceShowcase(db, sources);
  });
}

// ── обратная сборка ─────────────────────────────────────────────────────────

type Entity = Record<string, unknown> & { details?: string[] };

/**
 * Необязательные тексты категории: пустое поле хранится как NULL («не заполнено», roomText в
 * lib/validation.ts), runtime отдаёт его как "" (lib/rooms.ts). Сравниваются по смыслу: NULL ≡ ""
 */
const ROOM_OPTIONAL_TEXTS = new Set(["description", "long_description", "additional_note", "tagline", "story_heading", "highlight", "context_label"]);

/** Ключ строки media в слепке и в проверке: путь, у не демо-источника — с его префиксом (как в dumpModel) */
const mediaKey = (m: { source: string; path: string }) => `${m.source === "static_demo" ? "" : `${m.source}:`}${m.path}`;

/**
 * Состояние базы до прогона команды. Всё, что команде не принадлежит (витрина услуг, возможности
 * отеля, фото), после переключений этапа 9 и C7 ведёт владелец: если источник он уже правил
 * (updated_at у услуг или возможностей, загрузки — как sourceSwitched у категорий), эталон для этих
 * данных — сама база до прогона, а не конфиг. С конфигом их сверяет новая база (раздел 5), а то,
 * что прогон их не трогает, — ещё и legacyDigest.
 */
interface SourceState {
  ownerEdited: boolean;
  dump: ModelDump;
  /** Строки media, на которые до прогона не ссылалось ни одно место реестра (C7: «в обороте» до очистки) */
  unusedMedia: Set<string>;
}

function sourceState(db: Database.Database): SourceState {
  const edited = (sql: string) => db.prepare(sql).get() !== undefined;
  return {
    ownerEdited:
      edited("SELECT 1 FROM services WHERE updated_at IS NOT NULL") ||
      edited("SELECT 1 FROM hotel_amenities WHERE updated_at IS NOT NULL") ||
      edited("SELECT 1 FROM media WHERE source <> 'static_demo'"),
    dump: dumpModel(db),
    unusedMedia: new Set(
      (db.prepare(`SELECT source, path FROM media WHERE ${unreferencedMediaSql("media.id")}`).all() as { source: string; path: string }[]).map(mediaKey)
    ),
  };
}

/**
 * Новая модель против источников. Пишется отдельно от переноса: она не повторяет его логику,
 * а проверяет итог — что показывал старый сайт, то и лежит в модели, а каждый текст учтён.
 */
function verify(db: Database.Database, sources: ContentSources, rooms: ResolvedRoom[], source?: SourceState): string[] {
  const problems: string[] = [];
  const d = dumpModel(db);
  const fail = (m: string) => problems.push(m);
  const media = new Map(d.media.map((m) => [m.path, m]));

  // Номера. Сверяются категории из конфига — их части пишет перенос. Категория, созданная в
  // админке (этап 6), конфигу неизвестна: перенос её не создаёт и не наполняет, поэтому
  // фото у неё быть не должно («Главное в номере» с этапа 8 ведёт админка — у любой категории). Категория из конфига, которой нет среди проверяемых, —
  // лишняя, как и раньше.
  const configIds = new Set(sources.rooms.map((r) => r.id));
  const checked = rooms.filter((r) => configIds.has(r.id));
  const ids = new Set(checked.map((r) => r.id));
  for (const extra of d.categories.filter((c) => !ids.has(c.id))) {
    if (configIds.has(extra.id)) fail(`лишняя категория ${extra.id}`);
    else if (extra.photos.length > 0) fail(`категория вне конфига ${extra.id} получила фото`);
  }
  for (const room of checked) {
    const c = d.categories.find((x) => x.id === room.id);
    if (!c) {
      fail(`нет категории ${room.id}`);
      continue;
    }
    const expect: Record<string, unknown> = {
      slug: room.id,
      status: "published",
      published_at: null,
      is_active: room.isActive ? 1 : 0,
      name: room.name,
      description: room.description,
      long_description: room.longDescription,
      additional_note: room.additionalNote,
      tagline: room.tagline,
      story_heading: room.storyHeading,
      capacity: room.capacity,
      // Площадь, кровать / планировка и «особенность» сайт больше не читает (карточка номера,
      // задача 11) — в runtime их нет; что перенос не меняет эти колонки, проверяет снимок ядра
      // категорий (legacyDigest)
      highlight: room.highlight,
      context_label: room.contextLabel,
      catalog_group: room.group ?? null,
      sort_priority: room.sortPriority ?? null,
      price_per_night: room.pricePerNight,
      units_count: room.unitsCount,
    };
    for (const [key, value] of Object.entries(expect)) {
      const stored = ROOM_OPTIONAL_TEXTS.has(key) ? (c[key] ?? "") : c[key];
      if (stored !== value) fail(`${room.id}.${key}: ${JSON.stringify(c[key])} вместо ${JSON.stringify(value)}`);
    }
    if (!isDeepStrictEqual(JSON.parse(c.key_features as string), room.keyFeatures)) fail(`${room.id}: чипы отличий`);
    const photos = [room.photo, ...room.gallery].filter(Boolean);
    if (!isDeepStrictEqual(c.photos, photos)) fail(`${room.id}: фото ${JSON.stringify(c.photos)} вместо ${JSON.stringify(photos)}`);
    for (const p of photos) {
      const m = media.get(p);
      if (!m || m.alt !== null || m.focal !== null) fail(`${room.id}: у фото ${p} подпись должна выводиться из названия`);
    }
    // «Главное в номере» с этапа 8 не дело команды: его не сверяют с источниками, а то, что
    // прогон его не трогает, проверяют ядро категорий (CATEGORY_CORE) и раздел 11
  }

  // Витрина: кто где стоит
  const decisions = sources.decisions;
  const canonical = new Map<string, string>();
  const variantFate = new Map<string, TextFate>();
  for (const m of decisions.hotelAmenityMerges) {
    for (const v of m.variants) {
      canonical.set(v.text, m.name);
      variantFate.set(v.text, v);
    }
  }
  const link = (block: string, group: string, text: string) =>
    decisions.serviceLinks.find((l) => l.block === block && (l.group ?? "") === group && l.text === text);
  const services = new Map(d.services.map((s) => [s.id, s]));
  const serviceNames = new Map(
    (db.prepare("SELECT id, name FROM services").all() as { id: string; name: string }[]).map((s) => [s.id, s.name])
  );
  const amenities = new Map(d.hotelAmenities.map((h) => [h.name, h]));
  const usedServices = new Set<string>();

  const coverOk = (entity: Entity, fate: TextFate | undefined, text: string, where: string) => {
    if (!fate) return false;
    if ("store" in fate) {
      const stored = fate.store === "details" ? (entity.details ?? []).includes(text) : entity.description === text;
      if (!stored) fail(`${where} «${text}»: решение «дословно в ${fate.store}», а там нет`);
      return true;
    }
    for (const field of fate.covered as CoverField[]) {
      const v = entity[field];
      if (v === null || v === undefined || v === "" || (Array.isArray(v) && v.length === 0)) {
        fail(`${where} «${text}»: смысл обещан в ${field}, а поле пустое`);
      }
    }
    return true;
  };
  /** Строка учтена: совпадает с названием, лежит дословно в тексте или факте, или её судьба записана решением */
  const accounted = (entity: Entity, text: string, fate: TextFate | undefined, where: string) => {
    const values = [entity.name, entity.display_name, entity.description, entity.detail_description, entity.schedule, entity.note, ...(entity.details ?? [])];
    if (values.some((v) => v === text)) return;
    if (!coverOk(entity, fate, text, where)) fail(`${where}: текст «${text}» потерян — его нет ни в одном поле и нет решения`);
  };

  type Want = { service: string } | { hotelAmenity: string };
  const want: Record<string, Record<string, Want[]>> = {};
  const put = (block: string, group: string, ref: Want) => {
    want[block] ??= {};
    want[block]![group] ??= [];
    want[block]![group]!.push(ref);
  };

  // Источник уже вёл владелец: витрина, возможности и изображения — его, эталон — база до прогона
  const owner = source?.ownerEdited ? source : undefined;
  if (owner) {
    if (!isDeepStrictEqual(showcaseSlice(d), showcaseSlice(owner.dump))) fail("витрина услуг, возможности или «Ключевые услуги» владельца изменились");
    if (!isDeepStrictEqual(d.media, owner.dump.media)) fail("изображения или их подписи изменились");
    if (owner.dump.placements.services_featured) want.services_featured = structuredClone(owner.dump.placements.services_featured);
  }
  if (!owner) sources.featured.forEach((card, i) => {
    const where = `«Ключевые услуги» №${i + 1}`;
    let e: Entity | undefined;
    if (card.serviceId) {
      put("services_featured", "", { service: card.serviceId });
      const s = services.get(card.serviceId);
      if (!s) return fail(`${where}: нет услуги ${card.serviceId}`);
      usedServices.add(s.id);
      e = { ...s, name: serviceNames.get(s.id) };
      if (s.display_name !== card.title) fail(`${where}: витринное название «${s.display_name}» вместо «${card.title}»`);
    } else {
      const name = canonical.get(card.title) ?? card.title;
      put("services_featured", "", { hotelAmenity: name });
      const h = amenities.get(name);
      if (!h) return fail(`${where}: нет возможности «${name}»`);
      e = h;
      accounted(e, card.title, variantFate.get(card.title), where);
    }
    if (e.detail_description !== card.description) fail(`${where}: полный текст «${e.detail_description}»`);
    if (e.card_status !== (card.status ?? null)) fail(`${where}: бейдж ${e.card_status}`);
    if (e.schedule !== (card.schedule ?? null)) fail(`${where}: расписание ${e.schedule}`);
    if (e.note !== (card.note ?? null)) fail(`${where}: примечание ${e.note}`);
    const facts = card.details ?? [];
    if (!isDeepStrictEqual((e.details ?? []).slice(0, facts.length), facts)) fail(`${where}: факты ${JSON.stringify(e.details)}`);
    const link = card.serviceId ? (e.media as { path: string; alt: string | null }[])[0] : undefined;
    const cover = card.serviceId ? (link?.path ?? null) : (e.media as string | null);
    if (cover !== (card.image?.src ?? null)) fail(`${where}: фото ${cover}`);
    if (card.image) {
      const m = media.get(card.image.src);
      // Подпись карточки услуги — на связи (этап 9), возможности отеля — у файла
      const alt = card.serviceId ? link?.alt : m?.alt;
      if (!m || alt !== card.image.alt || m.focal !== (card.image.focal ?? null)) fail(`${where}: подпись фото «${alt}»`);
    }
  });

  const listItem = (block: string, group: string, title: string, description: string | undefined, where: string) => {
    const l = link(block, group, title);
    if (l) {
      put(block, group, { service: l.serviceId });
      const s = services.get(l.serviceId);
      if (!s) return fail(`${where}: нет услуги ${l.serviceId}`);
      usedServices.add(s.id);
      const e: Entity = { ...s, name: serviceNames.get(s.id) };
      accounted(e, title, l.title, where);
      if (description) {
        if (!l.description) fail(`${where}: короткий текст «${description}» услуги без решения`);
        else accounted(e, description, l.description, where);
      }
      return;
    }
    const name = canonical.get(title) ?? title;
    put(block, group, { hotelAmenity: name });
    const h = amenities.get(name);
    if (!h) return fail(`${where}: нет возможности «${name}»`);
    accounted(h, title, variantFate.get(title), where);
    if (description) accounted(h, description, undefined, where);
  };
  for (const category of sources.catalog) {
    category.items.forEach((text, i) => listItem("services_catalog", category.id, text, undefined, `«${category.title}» №${i + 1}`));
  }
  sources.care.forEach((item, i) => listItem("home_care", "", item.title, item.description, `«Сервис и забота» №${i + 1}`));

  // Список «Ещё для вашего комфорта» с шага C5 — единая модель услуг (перенос C2, админка): его
  // строк размещения нет ни у команды, ни у сайта. Пункты конфига выше по-прежнему сверяются с
  // сущностями; сам список сверяют npm run check:service-model и check:ordinary-services
  const catalogRefs = Object.values(want.services_catalog ?? {}).flat();
  delete want.services_catalog;
  // Строки блока, которые лежали в источнике до прогона (прежний локальный прогон части
  // placements_catalog до C5), — прежние данные: команда их не пишет и не удаляет
  if (source?.dump.placements.services_catalog) want.services_catalog = structuredClone(source.dump.placements.services_catalog);
  const blocks = new Set([...Object.keys(want), ...Object.keys(d.placements)]);
  for (const block of blocks) {
    const groups = new Set([...Object.keys(want[block] ?? {}), ...Object.keys(d.placements[block] ?? {})]);
    for (const group of groups) {
      const a = d.placements[block]?.[group] ?? [];
      const b = want[block]?.[group] ?? [];
      if (!isDeepStrictEqual(a, b)) fail(`размещения ${block}/${group}: ${JSON.stringify(a)} вместо ${JSON.stringify(b)}`);
    }
  }

  // Сущности не дублируются
  const names = d.hotelAmenities.map((h) => h.name.trim().toLocaleLowerCase("ru-RU"));
  names.forEach((n, i) => names.indexOf(n) !== i && fail(`две возможности «${d.hotelAmenities[i]!.name}»`));
  // Названия услуг — из конфига: владелец может назвать свою услугу как угодно (этап 9)
  const configNames = new Map(sources.services.map((s) => [s.id, s.name]));
  for (const h of d.hotelAmenities) {
    const clash = d.services.find(
      (s) => sameText(configNames.get(s.id) ?? "", h.name) || (s.display_name !== null && sameText(s.display_name, h.name))
    );
    if (clash) fail(`возможность «${h.name}» дублирует услугу ${clash.id}`);
    const shown =
      catalogRefs.some((r) => "hotelAmenity" in r && r.hotelAmenity === h.name) ||
      Object.values(d.placements).some((g) => Object.values(g).some((refs) => refs.some((r) => "hotelAmenity" in r && r.hotelAmenity === h.name)));
    if (!shown) fail(`возможность «${h.name}» нигде не показывается`);
  }
  for (const s of owner ? [] : d.services) {
    if (usedServices.has(s.id)) continue;
    // Услуга из возможности отеля (перенос в единую модель, шаг C2) — та же возможность в новой
    // модели: её карточку несёт сама возможность выше, услугу сверяет npm run check:service-model
    if (MIGRATED_AMENITY_SERVICES.has(s.id)) continue;
    const empty = s.display_name === null && s.detail_description === null && s.card_status === null && s.schedule === null &&
      s.note === null && s.details.length === 0 && s.media.length === 0;
    if (!empty) fail(`у услуги ${s.id} нет карточки, а витрина заполнена`);
  }

  // Порядок записан явно: у каждого списка позиции не повторяются (иначе он держится на порядке вставки)
  const ties = db
    .prepare(
      `SELECT 'размещения ' || block || '/' || group_key AS what FROM showcase_placements GROUP BY block, group_key
         HAVING COUNT(*) <> COUNT(DISTINCT sort_order)
       UNION ALL SELECT 'фото категории ' || category_id FROM room_category_media GROUP BY category_id
         HAVING COUNT(*) <> COUNT(DISTINCT sort_order)
       UNION ALL SELECT 'фото услуги ' || service_id FROM service_media GROUP BY service_id
         HAVING COUNT(*) <> COUNT(DISTINCT sort_order)`
    )
    .all() as { what: string }[];
  for (const { what } of ties) fail(`${what}: одинаковые позиции — порядок не записан`);

  // Изображения: каждое к чему-то привязано (места — реестр MEDIA_REFERENCES, как у очистки C7), файл
  // есть в /public. Не привязанное до прогона (загрузка владельца или заменённое им фото «в обороте»
  // до очистки) допустимо; прогон не вправе ни отвязать изображение, ни оставить новое без места
  const referenced = new Set(
    MEDIA_REFERENCES.flatMap(({ table, column }) =>
      (db.prepare(`SELECT x.source, x.path FROM "${table}" l JOIN media x ON x.id = l."${column}"`).all() as { source: string; path: string }[]).map(mediaKey)
    )
  );
  const rows = db.prepare("SELECT source, path FROM media").all() as { source: string; path: string }[];
  for (const m of rows) {
    const used = referenced.has(mediaKey(m)) || source?.unusedMedia.has(mediaKey(m)) === true;
    if (!used) fail(`изображение ${m.path} ни к чему не привязано`);
    if (m.source === "static_demo" && !fs.existsSync(path.join(PUBLIC, m.path))) fail(`файла ${m.path} нет в /public`);
  }
  return problems;
}

function verifyOk(label: string, dbPath: string, sources: ContentSources, rooms: ResolvedRoom[], source?: SourceState): void {
  const problems = withDb(dbPath, (db) => verify(db, sources, rooms, source));
  check(label, problems.length === 0, problems.slice(0, 8).join("; "));
}

function apply(dbPath: string, sources: ContentSources = configSources, parts: readonly Part[] = PARTS) {
  return withDb(dbPath, (db) => runSync(db, sources, parts));
}

function dump(dbPath: string): ModelDump {
  return withDb(dbPath, (db) => dumpModel(db));
}

function exec(dbPath: string, sql: string): void {
  withDb(dbPath, (db) => db.exec(sql));
}

const q = (s: string) => `'${s.replace(/'/g, "''")}'`;

// ── части: что каждой принадлежит ─────────────────────────────────────────────

const SLICES: Record<Part, (d: ModelDump) => unknown> = {
  placements_home: (d) => d.placements.home_care ?? {},
};

/** То, что с этапа 9 ведут переход и админка: витрина услуг, возможности, «Ключевые услуги» */
const showcaseSlice = (d: ModelDump) => [d.services, d.hotelAmenities, d.placements.services_featured ?? {}];

/** Порча данных части, которую должен исправить её прогон (выбор строк — по данным, не по демо) */
function corrupt(part: Part, d: ModelDump): string {
  void d;
  switch (part) {
    case "placements_home":
      return `UPDATE showcase_placements SET sort_order = 100 - sort_order WHERE block = 'home_care'`;
  }
}

/** Правка «владельца» после переключения части: остальные части её не трогают */
function ownerEdit(part: Part, d: ModelDump): string {
  void d;
  switch (part) {
    case "placements_home":
      return `UPDATE showcase_placements SET sort_order = 100 - sort_order WHERE block = 'home_care'`;
  }
}

// ── другой отель ────────────────────────────────────────────────────────────

/** Решения, которые относятся только к пунктам, что есть в этом наборе (иначе — устаревшие) */
function fitDecisions(sources: ContentSources): ContentDecisions {
  const texts = new Set([
    ...sources.featured.map((c) => c.title),
    ...sources.catalog.flatMap((c) => c.items),
    ...sources.care.map((c) => c.title),
  ]);
  const has = (block: string, group: string, text: string) =>
    block === "home_care"
      ? sources.care.some((c) => c.title === text)
      : sources.catalog.some((c) => c.id === group && c.items.includes(text));
  return {
    serviceLinks: sources.decisions.serviceLinks.filter((l) => has(l.block, l.group ?? "", l.text)),
    hotelAmenityMerges: sources.decisions.hotelAmenityMerges
      .map((m) => ({ ...m, variants: m.variants.filter((v) => texts.has(v.text)) }))
      .filter((m) => m.variants.length > 0),
  };
}

function variant(name: string, edit: (s: ContentSources) => void): [string, ContentSources] {
  const s = structuredClone(configSources);
  edit(s);
  s.decisions = fitDecisions(s);
  return [name, s];
}

function otherHotels(): [string, ContentSources][] {
  const base = configSources;
  const anyPhoto = base.rooms.flatMap((r) => [r.photo, ...r.gallery]);
  return [
    variant("на одну категорию больше, общие фото, без sortPriority и группы", (s) => {
      const extra = structuredClone(s.rooms[s.rooms.length - 1]!);
      extra.id = "family";
      extra.name = "Семейный";
      extra.gallery = [anyPhoto[0]!, anyPhoto[anyPhoto.length - 1]!];
      delete extra.sortPriority;
      delete extra.group;
      s.rooms.push(extra);
    }),
    variant("одна категория", (s) => {
      s.rooms = [s.rooms[s.rooms.length - 1]!];
    }),
    // «Главное» с отдельным фото: его строку media держит только блок — прогон её не удаляет
    variant("галерея из одного фото, «Главное» с отдельным фото и без «Главного»", (s) => {
      s.rooms[0]!.gallery = [];
      s.rooms[0]!.feature!.image = "/images/rooms/shared/room-bed-detail.png";
      if (s.rooms[1]) delete (s.rooms[1] as Partial<Room>).feature;
    }),
    variant("карточки: без фото, новая без услуги, на одну меньше", (s) => {
      // Убирается карточка, на поля которой не опираются решения владельца (обратный случай — в отказах)
      const relied = new Set(
        s.decisions.hotelAmenityMerges.filter((m) => m.variants.some((v) => "covered" in v && v.covered.length > 0)).map((m) => m.name)
      );
      const removable = s.featured.findIndex((c) => !c.serviceId && !relied.has(c.title));
      s.featured.splice(removable >= 0 ? removable : s.featured.length - 1, 1);
      const withService = s.featured.findIndex((c) => c.serviceId);
      const noService = s.featured.find((c) => !c.serviceId);
      if (noService) delete noService.image;
      if (withService >= 0 && s.featured[withService]) delete s.featured[withService]!.image;
      s.featured.push({ id: "conf", title: "Конференц-сервис", description: "Подготовим зал к встрече.", status: "on_request", image: { src: "/images/services/cta.png", alt: "Зал" } });
    }),
    variant("две группы списка с другим числом пунктов, три пункта главной", (s) => {
      s.catalog = [
        { ...s.catalog[0]!, items: s.catalog[0]!.items.slice(0, 3) },
        { ...s.catalog[s.catalog.length - 1]!, items: [...s.catalog[s.catalog.length - 1]!.items, "Утюг", "Зонт"] },
      ];
      s.care = s.care.slice(0, 3);
    }),
    variant("пустые «Ключевые услуги» и «Сервис и забота», один пункт списка", (s) => {
      s.featured = [];
      s.care = [];
      s.catalog = [{ id: "only", title: "Всё", items: ["Лифт"] }];
    }),
  ];
}

/** Недопустимые источники: каждый — отказ без записи */
function refusals(): [string, ContentSources][] {
  const make = (name: string, edit: (s: ContentSources) => void): [string, ContentSources] => {
    const s = structuredClone(configSources);
    edit(s);
    return [name, s];
  };
  const card = (s: ContentSources) => s.featured.find((c) => c.serviceId)!;
  return [
    make("карточка ссылается на несуществующую услугу", (s) => (card(s).serviceId = "nope")),
    make("пункт списка совпадает с названием услуги без решения", (s) => s.catalog[0]!.items.push("Трансфер по городу")),
    make("решение ссылается на пункт, которого нет", (s) => {
      const l = s.decisions.serviceLinks.find((x) => x.block === "services_catalog")!;
      const group = s.catalog.find((c) => c.id === l.group)!;
      group.items = group.items.filter((t) => t !== l.text);
    }),
    // Подпись возможности отеля — у файла (у карточки услуги — своя, на связи: это не отказ)
    make("одно фото с разными подписями у номера и возможности отеля", (s) => {
      const c = s.featured.find((x) => !x.serviceId && x.image)!;
      c.image = { src: s.rooms[0]!.photo, alt: "Своя подпись" };
    }),
    make("одна сущность дважды в одной группе", (s) => {
      const m = s.decisions.hotelAmenityMerges.find((x) => x.variants.some((v) => s.catalog.some((c) => c.items.includes(v.text))))!;
      const group = s.catalog.find((c) => m.variants.some((v) => c.items.includes(v.text)))!;
      group.items.push(m.name);
    }),
    make("короткий текст возможности в двух местах по-разному", (s) => {
      const m = s.decisions.hotelAmenityMerges.find((x) => x.variants.some((v) => "store" in v && v.store === "description"))!;
      s.care.push({ title: m.name, description: "Другой короткий текст" });
    }),
    make("убрана карточка, на поля которой опирается решение", (s) => {
      const relied = s.decisions.hotelAmenityMerges.find((m) =>
        m.variants.some((v) => "covered" in v && v.covered.some((f) => f === "schedule" || f === "details"))
      )!;
      s.featured = s.featured.filter((c) => c.title !== relied.name);
    }),
    make("решение обещает смысл в пустом поле", (s) => {
      const v = s.decisions.hotelAmenityMerges.flatMap((m) => m.variants).find((x) => "covered" in x)!;
      Object.assign(v, { covered: ["note"] });
      delete (v as { store?: string }).store;
    }),
    make("решение кладёт текст в короткий текст услуги (его ведёт админка)", (s) => {
      const l = s.decisions.serviceLinks.find((x) => x.title)!;
      l.title = { store: "description" };
    }),
  ];
}

// ── 11. общие строки media «Главного в номере» и галереи ─────────────────────

/** Колонки блока всех категорий и строки media, на которые он ссылается, — целиком */
function featureState(db: Database.Database): string {
  return JSON.stringify([
    db.prepare("SELECT id, feature_enabled, feature_eyebrow, feature_heading, feature_text, feature_media_id FROM room_categories ORDER BY id").all(),
    db.prepare(`SELECT id, source, path, alt, focal, created_at FROM media WHERE id IN (${FEATURE_MEDIA}) ORDER BY id`).all(),
  ]);
}

/**
 * Что сломано у блока после прогона по сравнению с `before` (featureState до него): колонки или
 * строка изменились (в том числе удалена), ссылка не цела, одно изображение лежит в двух строках
 * или галерея и блок держат разные строки одного фото
 */
function sharedMediaProblems(db: Database.Database, before: string): string[] {
  const problems: string[] = [];
  if (featureState(db) !== before) problems.push("колонки блока или его строки media изменились");
  const broken = (db.pragma("foreign_key_check") as unknown[]).length;
  if (broken > 0) problems.push(`нарушены внешние ключи (${broken})`);
  const dup = db.prepare("SELECT path FROM media GROUP BY path HAVING COUNT(*) > 1").all() as { path: string }[];
  if (dup.length > 0) problems.push(`одно изображение в нескольких строках: ${dup.map((d) => d.path).join(", ")}`);
  const split = db
    .prepare(
      `SELECT DISTINCT rc.id FROM room_categories rc
         JOIN media f ON f.id = rc.feature_media_id
         JOIN room_category_media l ON l.category_id = rc.id
         JOIN media g ON g.id = l.media_id
       WHERE g.path = f.path AND g.id <> f.id`
    )
    .all() as { id: string }[];
  if (split.length > 0) problems.push(`галерея и блок держат разные строки одного фото: ${split.map((r) => r.id).join(", ")}`);
  return problems;
}

/** Блоки, фото которых стоит и в галерее той же категории, — по конфигу */
function sharedInConfig(rooms: Room[]): number {
  return rooms.filter((r) => r.feature?.image && [r.photo, ...r.gallery].includes(r.feature.image)).length;
}

/** Сколько категорий держат фото блока той же строкой, что и галерея */
function sharedInDb(db: Database.Database): number {
  return (
    db
      .prepare(
        `SELECT COUNT(DISTINCT rc.id) AS n FROM room_categories rc
           JOIN room_category_media l ON l.category_id = rc.id AND l.media_id = rc.feature_media_id`
      )
      .get() as { n: number }
  ).n;
}

/**
 * Колонки блока так, как их писала часть `room_feature` переноса этапа 4 (удалена на этапе 8):
 * строка media — по пути, существующая переиспользуется. Нужна, чтобы собрать базу этапа 4
 */
function stage4Feature(db: Database.Database, rooms: Room[]): void {
  for (const room of rooms) {
    if (!db.prepare("SELECT 1 FROM room_categories WHERE id = ?").get(room.id)) continue;
    const f = room.feature;
    let mediaId: number | null = null;
    if (f?.image) {
      const row = db.prepare("SELECT id FROM media WHERE source = 'static_demo' AND path = ?").get(f.image) as { id: number } | undefined;
      mediaId = row ? row.id : Number(db.prepare("INSERT INTO media (source, path) VALUES ('static_demo', ?)").run(f.image).lastInsertRowid);
    }
    db.prepare(
      `UPDATE room_categories SET feature_enabled = ?, feature_eyebrow = ?, feature_heading = ?, feature_text = ?, feature_media_id = ? WHERE id = ?`
    ).run(f ? 1 : 0, f?.eyebrow ?? null, f?.heading ?? null, f?.text ?? null, mediaId, room.id);
  }
}

/**
 * Фото категорий так, как их писала часть `room_photos` переноса этапа 4 (удалена в C7): строка
 * media — по пути, существующая переиспользуется, подпись на связи пуста. Нужна, чтобы собрать базу этапа 4
 */
function stage4Photos(db: Database.Database, rooms: Room[]): void {
  for (const room of rooms) {
    if (!db.prepare("SELECT 1 FROM room_categories WHERE id = ?").get(room.id)) continue;
    [room.photo, ...room.gallery].filter(Boolean).forEach((p, index) => {
      const row = db.prepare("SELECT id FROM media WHERE source = 'static_demo' AND path = ?").get(p) as { id: number } | undefined;
      const mediaId = row ? row.id : Number(db.prepare("INSERT INTO media (source, path) VALUES ('static_demo', ?)").run(p).lastInsertRowid);
      db.prepare("INSERT INTO room_category_media (category_id, media_id, sort_order) VALUES (?, ?, ?)").run(room.id, mediaId, index);
    });
  }
}

async function checkSharedFeatureMedia(base: string, fresh: string): Promise<void> {
  console.log("\nОбщие строки media у «Главного в номере» и галереи (граница этапов 8 и C7):");
  const expectShared = sharedInConfig(configSources.rooms);
  if (expectShared === 0) console.log("  (в конфиге нет блока с фото из галереи — общая строка проверяется только на испорченных копиях)");

  // Прогон команды (все части и с диска, как у человека): строки блока и галереи она не меняет,
  // не удаляет и не дублирует — media команда не пишет вообще
  const runs = async (label: string, start: string) => {
    const db = await clone(start, "shared-all");
    const before = withDb(db, featureState);
    const media = withDb(db, (x) => digestTable(x, "media"));
    apply(db, configSources, PARTS);
    const problems = withDb(db, (x) => sharedMediaProblems(x, before));
    const shared = withDb(db, sharedInDb);
    check(
      `${label}, все части команды: строка блока не изменена и не удалена, ссылка цела, дублей нет, галерея держит ту же строку (${shared})`,
      problems.length === 0 && shared === expectShared && withDb(db, (x) => digestTable(x, "media")) === media,
      `${problems.join("; ")} общих: ${shared} из ${expectShared}`
    );
    const cliDb = await clone(start, "shared-cli");
    const cliBefore = withDb(cliDb, featureState);
    const run = cli([`--db=${cliDb}`, "--apply"]);
    const cliProblems = withDb(cliDb, (x) => sharedMediaProblems(x, cliBefore));
    check(`${label}, команда --apply: то же`, run.code === 0 && cliProblems.length === 0, `${cliProblems.join("; ")} ${run.out.slice(-200)}`);
  };

  // (а) База этапа 4: перенос записал фото категорий и (удалённой теперь частью) блок — блок и
  // галерея делят строку media; затем переходы этапа 8 и C7 ничего в ней не меняют
  const a = await clone(base, "shared-stage4");
  // Остаются изображения всех мест реестра, кроме сбрасываемых здесь блока и галерей категорий
  const keptMedia = MEDIA_REFERENCES.filter(({ table }) => table !== "room_categories" && table !== "room_category_media")
    .map(({ table, column }) => `SELECT "${column}" FROM "${table}" WHERE "${column}" IS NOT NULL`)
    .join(" UNION ");
  withDb(a, (db) =>
    db.exec(`DELETE FROM legacy_handoff WHERE key IN ('room_feature', 'room_photos');
      UPDATE room_categories SET feature_enabled = 0, feature_eyebrow = NULL, feature_heading = NULL, feature_text = NULL, feature_media_id = NULL;
      DELETE FROM room_category_media;
      DELETE FROM media WHERE id NOT IN (${keptMedia});`)
  );
  withDb(a, (db) => stage4Photos(db, configSources.rooms));
  withDb(a, (db) => stage4Feature(db, configSources.rooms));
  check("(а) база этапа 4: блок и галерея делят строку media", withDb(a, sharedInDb) === expectShared);
  const stage4 = withDb(a, (db) => [featureState(db), digestTable(db, "media"), digestTable(db, "room_category_media")].join());
  withDb(a, (db) => handoffRoomFeatures(db));
  check(
    "(а) переход этапа 8 на ней переиспользует ту же строку: колонки и media не изменились, метка есть",
    withDb(a, (db) => [featureState(db), digestTable(db, "media"), digestTable(db, "room_category_media")].join()) === stage4 &&
      withDb(a, (db) => db.prepare("SELECT 1 FROM legacy_handoff WHERE key = 'room_feature'").get() !== undefined)
  );
  withDb(a, (db) => handoffRoomPhotos(db));
  check(
    "(а) переход фото (C7) на ней не переписывает записанные галереи: связи и media не изменились, метка есть",
    withDb(a, (db) => [featureState(db), digestTable(db, "media"), digestTable(db, "room_category_media")].join()) === stage4 &&
      withDb(a, (db) => db.prepare("SELECT 1 FROM legacy_handoff WHERE key = 'room_photos'").get() !== undefined)
  );
  await runs("(а) база этапа 4", a);

  // (б) Новая база «как на сервере»: строки media фото блоков первым создал переход этапа 8,
  // галереи в базе ещё нет — переход фото должен переиспользовать эти строки
  const b = await clone(fresh, "shared-new");
  withDb(b, (db) =>
    db.exec(`DELETE FROM room_category_media; DELETE FROM legacy_handoff WHERE key = 'room_photos';
      DELETE FROM media WHERE id NOT IN (${NON_GALLERY_MEDIA})`)
  );
  const pre = withDb(b, (db) => ({
    links: (db.prepare("SELECT COUNT(*) AS n FROM room_category_media").get() as { n: number }).n,
    feature: (db.prepare(`SELECT COUNT(*) AS n FROM media WHERE id IN (${FEATURE_MEDIA})`).get() as { n: number }).n,
  }));
  check("(б) новая база без галерей: строки фото блоков есть, галереи нет", pre.links === 0 && pre.feature > 0, JSON.stringify(pre));
  const preState = withDb(b, featureState);
  withDb(b, (db) => handoffRoomPhotos(db));
  const bProblems = withDb(b, (x) => sharedMediaProblems(x, preState));
  check(
    `(б) переход фото переиспользует строки блока: строка блока не изменена, дублей нет, галерея держит ту же строку (${withDb(b, sharedInDb)})`,
    bProblems.length === 0 && withDb(b, sharedInDb) === expectShared,
    bProblems.join("; ")
  );
  await runs("(б) новая база", b);

  // Чувствительность: испорченный результат ловится (удаление, правка, дубль строки блока)
  const shown = await clone(b, "shared-sense");
  const ref = withDb(shown, featureState);
  const featureRow = "(SELECT MIN(feature_media_id) FROM room_categories WHERE feature_media_id IS NOT NULL)";
  for (const [name, sql] of [
    ["удалена строка блока", `PRAGMA foreign_keys = OFF; DELETE FROM media WHERE id = ${featureRow}`],
    ["изменена подпись строки блока", `UPDATE media SET alt = 'чужая подпись' WHERE id = ${featureRow}`],
    [
      "дубль: галерея держит другую строку того же фото",
      `INSERT INTO media (source, path) SELECT 'uploaded', path FROM media WHERE id = ${featureRow};
       UPDATE room_category_media SET media_id = (SELECT MAX(id) FROM media) WHERE media_id = ${featureRow}`,
    ],
  ] as const) {
    const db = await clone(shown, "shared-break");
    exec(db, sql);
    const problems = withDb(db, (x) => sharedMediaProblems(x, ref));
    check(`чувствительность: ${name} — замечено`, problems.length > 0, "порча не замечена");
  }

  // Защита в коде: строку, которую держит только блок, прогон не удаляет и не переподписывает
  const own = "/images/rooms/shared/room-bed-detail.png";
  const rooms = structuredClone(configSources.rooms);
  rooms[0]!.feature = { eyebrow: "", heading: "Заголовок", text: "Текст", image: own };
  const solo = await clone(fresh, "shared-solo");
  withDb(solo, (db) => {
    db.exec("DELETE FROM legacy_handoff WHERE key = 'room_feature'");
    handoffRoomFeatures(db, rooms);
  });
  const ownRow = () => withDb(solo, (db) => db.prepare("SELECT id, alt, focal FROM media WHERE path = ?").get(own) as { id: number; alt: string | null } | undefined);
  const soloBefore = ownRow();
  const soloState = withDb(solo, featureState);
  apply(solo, configSources, PARTS);
  check(
    "строку только блока прогон всех частей не удаляет и не переподписывает",
    soloBefore !== undefined && isDeepStrictEqual(ownRow(), soloBefore) && withDb(solo, featureState) === soloState,
    JSON.stringify(ownRow())
  );
}

// ── запуск ────────────────────────────────────────────────────────────────────

async function main() {
  if (!fs.existsSync(SOURCE)) {
    console.error(`Нет базы ${SOURCE}. Нужна существующая база: npm run db:seed или DATABASE_PATH на неё.`);
    process.exitCode = 1;
    return;
  }

  // База до переноса: копия источника, поднятая обычным запуском — схема и переключённые
  // категории (этап 5), без данных частей
  console.log(`\nИсходная база (копия ${SOURCE}):`);
  const raw = await clone(SOURCE, "source");
  const rawOverrides = withDb(raw, readOverrides);
  const up = init(raw, false);
  check("копия поднимается без ошибок", up.code === 0 && up.stderr === "", up.stderr);
  // Источник мог быть уже наполнен — исходное состояние без данных частей; порядок — по внешним ключам
  withDb(raw, stripParts);
  const base = await clone(raw, "base");
  const runtimeBefore = runtime(await clone(base, "runtime-before"));
  const legacyBefore = withDb(base, legacyDigest);
  // Источник мог быть переключён раньше и с тех пор правиться в админке — тогда сверять не с чем
  const sourceSwitched = withDb(base, (db) => db.prepare("SELECT updated_at FROM room_categories WHERE updated_at IS NOT NULL").get() !== undefined);
  if (!sourceSwitched) {
    check(
      "переключённые категории совпадают с тем, что показывал сайт до этапа 5",
      isDeepStrictEqual(preStage5View(legacyRooms(configSources.rooms, rawOverrides)), preStage5View(runtimeBefore.rooms))
    );
  }

  // 1–3. перенос, обратная сборка, старые данные, повтор
  console.log("\nПеренос текущего отеля:");
  const baseState = withDb(base, sourceState);
  if (baseState.ownerEdited) console.log("  (источник уже вёл владелец: витрину, возможности и изображения сверяем с ним до прогона, не с конфигом)");
  const applied = await clone(base, "applied");
  const first = apply(applied);
  check("перенос записал модель", first.total > 0, "ни одной записи");
  verifyOk("обратная сборка совпадает с runtime и конфигом", applied, configSources, runtimeBefore.rooms, baseState);
  check("прежние таблицы, основные колонки services и ядро категорий не изменились", withDb(applied, legacyDigest) === legacyBefore);
  const runtimeAfter = runtime(await clone(applied, "runtime-after"));
  check("runtime отвечает так же: номера, продажа, услуги", isDeepStrictEqual(runtimeAfter, runtimeBefore));
  const digest = withDb(applied, fullDigest);
  const second = apply(applied);
  check("повторный перенос — ноль изменений", second.total === 0, JSON.stringify(second.changes));
  check("после повтора база побайтно та же", withDb(applied, fullDigest) === digest);
  const clean = dump(applied);
  const counts = {
    категорий: clean.categories.length,
    изображений: clean.media.length,
    возможностей: clean.hotelAmenities.length,
    размещений: Object.values(clean.placements).reduce((n, g) => n + Object.values(g).reduce((m, r) => m + r.length, 0), 0),
  };
  console.log(`  (текущий набор: ${Object.entries(counts).map(([k, v]) => `${k} ${v}`).join(", ")})`);

  console.log("\nКоманда: без --apply ничего не пишет:");
  decoy = await clone(base, "decoy");
  const decoyBefore = withDb(decoy, fullDigest);
  const untouched = await clone(base, "cli");
  const before = { file: sha(untouched), data: withDb(untouched, fullDigest) };
  const checkRun = cli([`--db=${untouched}`]);
  check("проверка на ненаполненной базе — код 1 (есть что записать)", checkRun.code === 1, checkRun.out.slice(-400));
  const reportRun = cli([`--db=${untouched}`, "--report"]);
  check("отчёт — код 1, расхождения названы", reportRun.code === 1 && reportRun.out.includes("Совпадает с источниками: нет"), reportRun.out.slice(-400));
  const partRun = cli([`--db=${untouched}`, "--part=placements_home"]);
  check("проверка выбранной части — код 1", partRun.code === 1, partRun.out.slice(-400));
  const photosRun = cli([`--db=${untouched}`, "--part=room_photos", "--apply"]);
  check(
    "части room_photos больше нет (C7) — отказ, код 2",
    photosRun.code === 2 && photosRun.out.includes("неизвестные части: room_photos"),
    photosRun.out.slice(-400)
  );
  for (const removed of ["service_showcase", "hotel_amenities", "placements_featured"]) {
    const run = cli([`--db=${untouched}`, `--part=${removed}`, "--apply"]);
    check(
      `части ${removed} больше нет (этап 9) — отказ, код 2`,
      run.code === 2 && run.out.includes(`неизвестные части: ${removed}`),
      run.out.slice(-400)
    );
  }
  const featureRun = cli([`--db=${untouched}`, "--part=room_feature", "--apply"]);
  check(
    "части room_feature больше нет (этап 8) — отказ, код 2",
    featureRun.code === 2 && featureRun.out.includes("неизвестные части: room_feature"),
    featureRun.out.slice(-400)
  );
  const roomsRun = cli([`--db=${untouched}`, "--part=rooms", "--apply"]);
  check("части rooms больше нет — отказ, код 2", roomsRun.code === 2 && roomsRun.out.includes("неизвестные части: rooms"), roomsRun.out.slice(-400));
  const amenitiesRun = cli([`--db=${untouched}`, "--part=room_amenities", "--apply"]);
  check(
    "части room_amenities больше нет (этап 7) — отказ, код 2",
    amenitiesRun.code === 2 && amenitiesRun.out.includes("неизвестные части: room_amenities"),
    amenitiesRun.out.slice(-400)
  );
  const unswitched = await clone(base, "unswitched");
  exec(unswitched, "DELETE FROM legacy_handoff");
  const unswitchedRun = cli([`--db=${unswitched}`, "--apply"]);
  check("непереключённая база — отказ, код 2", unswitchedRun.code === 2 && unswitchedRun.out.includes("не переключены"), unswitchedRun.out.slice(-400));
  const orphan = await clone(base, "orphan");
  exec(orphan, "DELETE FROM showcase_placements; DELETE FROM hotel_amenities;");
  const orphanRun = cli([`--db=${orphan}`, "--part=placements_home"]);
  check("размещения без возможностей отеля (их создаёт переход) — отказ, код 2", orphanRun.code === 2, orphanRun.out.slice(-400));
  const badPart = cli([`--db=${untouched}`, "--part=nope", "--apply"]);
  check("неизвестная часть — отказ, код 2", badPart.code === 2, badPart.out.slice(-400));
  // Строгий разбор аргументов: непонятное — отказ до открытия любой базы (в том числе рабочей)
  const working = [SOURCE, `${SOURCE}-wal`].map((f) => (fs.existsSync(f) ? sha(f) : "нет"));
  for (const [args, expect] of [
    [["--db", untouched, "--apply"], "со знаком равенства"],
    [[`--db=${untouched}`, "--Apply"], "неизвестный аргумент"],
    [["--db=", "--apply"], "пустое значение"],
    [[`--db=${untouched}`, "--apply", "--apply"], "дважды"],
    [[`--db=${untouched}`, "--apply", "лишнее"], "неизвестный аргумент"],
  ] as const) {
    const run = cli([...args]);
    check(
      `аргументы ${args.map((a) => a.replace(untouched, "<копия>")).join(" ")} — отказ, код 2`,
      run.code === 2 && run.out.includes(expect) && !run.out.includes("База:"),
      run.out.slice(-300)
    );
  }
  check(
    "непонятные аргументы не тронули ни рабочую базу, ни базу по умолчанию",
    isDeepStrictEqual([SOURCE, `${SOURCE}-wal`].map((f) => (fs.existsSync(f) ? sha(f) : "нет")), working) &&
      withDb(decoy, fullDigest) === decoyBefore
  );
  check("файл базы и данные не изменились", sha(untouched) === before.file && withDb(untouched, fullDigest) === before.data);
  const appliedCli = cli([`--db=${untouched}`, "--apply"]);
  check("--apply — код 0", appliedCli.code === 0, appliedCli.out.slice(-400));
  check("--apply командой даёт тот же результат", isDeepStrictEqual(dump(untouched), clean));
  const again = cli([`--db=${untouched}`]);
  check("проверка после записи — код 0, изменений нет", again.code === 0 && again.out.includes("совпадает"), again.out.slice(-400));

  // 4. правки администратора: в категориях (как их пишет админка) и в услугах
  console.log("\nБаза с правками администратора:");
  const edited = await clone(base, "admin-edits");
  const [c0, c1] = [configSources.rooms[0]!, configSources.rooms[1] ?? configSources.rooms[0]!];
  const cardService = configSources.featured.find((c) => c.serviceId)!.serviceId!;
  exec(
    edited,
    `UPDATE room_categories SET price_per_night = ${c0.pricePerNight + 1234}, description = 'Описание администратора', is_active = 1, updated_at = datetime('now') WHERE id = ${q(c0.id)};
     UPDATE room_categories SET is_active = 0, updated_at = datetime('now') WHERE id = ${q(c1.id)};
     UPDATE services SET name = 'Переименовано администратором', description = 'Текст администратора', price = 7, is_active = 0 WHERE id = ${q(cardService)};
     INSERT INTO services (id, name, description, price, unit, sort_order) VALUES ('svc_admin1', 'Новая услуга', 'Своя', 100, 'once', 99);`
  );
  const editedLegacy = withDb(edited, legacyDigest);
  const editedRuntime = runtime(await clone(edited, "runtime-edits"));
  const editedState = withDb(edited, sourceState);
  apply(edited);
  verifyOk("обратная сборка совпадает с runtime (цена, описание, снятие с продажи)", edited, configSources, editedRuntime.rooms, editedState);
  check("правки категорий, услуг и старые таблицы перенос не тронул", withDb(edited, legacyDigest) === editedLegacy);
  const ed = dump(edited);
  check(
    "снятая и переименованная услуга сохранила витрину и размещения",
    ed.services.find((s) => s.id === cardService)?.display_name === configSources.featured.find((c) => c.serviceId === cardService)!.title &&
      Object.values(ed.placements).some((g) => Object.values(g).some((r) => r.some((x) => "service" in x && x.service === cardService)))
  );
  check(
    "созданная администратором услуга — без витрины и размещений",
    isDeepStrictEqual(ed.services.find((s) => s.id === "svc_admin1"), {
      id: "svc_admin1", display_name: null, detail_description: null, card_status: null, schedule: null, details: [], note: null, media: [],
    })
  );
  // Правка старого кода в room_overrides — дело переключения, а не команды: она её не читает
  exec(edited, `UPDATE room_overrides SET price_per_night = 4321 WHERE room_id = ${q(c0.id)}`);
  check("команда не читает room_overrides: правка в ней не даёт изменений", withDb(await clone(edited, "stale"), (db) => runSync(db, configSources)).total === 0);

  // 5. новая база
  console.log("\nНовая база (db:ensure-admin на папке без базы):");
  const fresh = path.join(WORK_DIR, "fresh", "data", "hotel.db");
  const made = init(fresh, true);
  check("первый запуск без ошибок", made.code === 0 && made.stderr === "", made.stderr);
  const freshStore = withDb(fresh, (db) =>
    [
      `SELECT COUNT(*) AS n FROM media WHERE id NOT IN (${HANDOFF_MEDIA})`,
      `SELECT COUNT(*) AS n FROM showcase_placements WHERE block IN ${PART_BLOCKS}`,
    ].map((sql) => (db.prepare(sql).get() as { n: number }).n)
  );
  check(
    "данных оставшейся части первый запуск не создаёт («Сервис и забота»); остальное — переходы",
    freshStore.every((n) => n === 0),
    freshStore.join(",")
  );
  check(
    "фото категорий конфига на новой базе — переход при открытии: список и порядок как в конфиге",
    withDb(fresh, (db) =>
      configSources.rooms.every((room) =>
        isDeepStrictEqual(
          (db.prepare("SELECT m.path FROM room_category_media l JOIN media m ON m.id = l.media_id WHERE l.category_id = ? ORDER BY l.sort_order").all(room.id) as { path: string }[]).map((r) => r.path),
          [room.photo, ...room.gallery].filter(Boolean)
        )
      )
    )
  );
  const freshBase = await clone(fresh, "fresh-base");
  const freshCopy = await clone(fresh, "fresh");
  apply(freshCopy);
  verifyOk("перенос на новой базе совпадает с конфигом", freshCopy, configSources, legacyRooms(configSources.rooms, new Map()));
  check("повтор на новой базе — ноль изменений", apply(freshCopy).total === 0);

  // 6. грязные состояния
  console.log("\nГрязные и частичные состояния сходятся к чистому результату:");
  const dirty = await clone(applied, "dirty");
  exec(dirty, PARTS.map((p) => corrupt(p, clean)).join(";\n"));
  exec(
    dirty,
    `INSERT INTO showcase_placements (block, service_id, sort_order) SELECT 'home_care', MIN(id), 50 FROM services
       WHERE id NOT IN (SELECT service_id FROM showcase_placements WHERE block = 'home_care' AND service_id IS NOT NULL);`
  );
  const healed = apply(dirty);
  check("грязная модель исправлена", healed.total > 0);
  check("результат равен чистому переносу", isDeepStrictEqual(dump(dirty), clean));
  check("повтор после исправления — ноль изменений", apply(dirty).total === 0);
  verifyOk("обратная сборка после исправления", dirty, configSources, runtimeBefore.rooms, baseState);

  const partial = await clone(base, "partial");
  apply(partial, configSources, ["placements_home"]);
  apply(partial);
  check("перенос по частям в несколько заходов даёт тот же результат", isDeepStrictEqual(dump(partial), clean));

  // 7. независимость частей
  console.log("\nНезависимость частей:");
  // Пара частей нужна, чтобы одна ждала правку владельца, а другая — исправление; одна часть пары не даёт
  for (const [i, part] of PARTS.length > 1 ? PARTS.entries() : []) {
    const other = PARTS[(i + 1) % PARTS.length]!;
    const db = await clone(applied, `owned-${part}`);
    exec(db, ownerEdit(part, clean));
    const owned = dump(db);
    exec(db, corrupt(other, owned));
    let refused = "";
    try {
      apply(db, configSources, PARTS.filter((p) => p !== part));
    } catch (e) {
      refused = e instanceof BootstrapRefusal ? e.message : String(e);
    }
    const after = dump(db);
    const ok = refused === "" && isDeepStrictEqual(SLICES[part](after), SLICES[part](owned));
    const restored = isDeepStrictEqual(SLICES[other](after), SLICES[other](clean));
    check(`${part}: правка владельца не тронута, ${other} исправлен`, ok && restored, refused || "срезы разошлись");
  }
  for (const part of PARTS) {
    const db = await clone(applied, `alone-${part}`);
    exec(db, PARTS.map((p) => corrupt(p, clean)).join(";\n"));
    const was = dump(db);
    apply(db, configSources, [part]);
    const after = dump(db);
    const othersSame = (PARTS as readonly Part[]).filter((p): boolean => p !== part).every((p) => isDeepStrictEqual(SLICES[p](after), SLICES[p](was)));
    check(
      `${part} в одиночку исправляет своё и не трогает чужое и ядро категорий`,
      othersSame && isDeepStrictEqual(coreOf(after), coreOf(was)) && isDeepStrictEqual(SLICES[part](after), SLICES[part](clean))
    );
  }

  {
    // Витрина, возможности и «Ключевые услуги» с этапа 9 — не дело команды: правку владельца и
    // даже порчу полный прогон не трогает
    const db = await clone(applied, "showcase-owner");
    exec(
      db,
      `UPDATE services SET display_name = 'Своя витрина', details = '["свой факт"]', note = 'своё' WHERE id = (SELECT MIN(id) FROM services);
       UPDATE service_media SET alt = NULL; UPDATE hotel_amenities SET description = 'Свой текст', note = 'своё' WHERE id = (SELECT MIN(id) FROM hotel_amenities);
       UPDATE showcase_placements SET sort_order = 100 - sort_order WHERE block = 'services_featured';
       DELETE FROM showcase_placements WHERE id = (SELECT MAX(id) FROM showcase_placements WHERE block = 'services_featured');`
    );
    const was = dump(db);
    apply(db);
    const run = cli([`--db=${db}`, "--apply"]);
    check(
      "витрину услуг, возможности и «Ключевые услуги» владельца полный прогон не трогает (функция и команда)",
      run.code === 0 && isDeepStrictEqual(showcaseSlice(dump(db)), showcaseSlice(was)),
      run.out.slice(-300)
    );
  }

  {
    const db = await clone(applied, "core-edited");
    exec(db, `UPDATE room_categories SET name = 'Своё имя', price_per_night = 99999, tagline = 'своё', sort_order = 7, updated_at = datetime('now') WHERE id = ${q(clean.categories[0]!.id)};
              INSERT INTO room_categories (id, name) VALUES ('room_owner1', 'Черновик владельца');`);
    const was = dump(db);
    apply(db);
    const after = dump(db);
    const draft = after.categories.find((c) => c.id === "room_owner1");
    check(
      "полный прогон не меняет ядро категорий и не наполняет категорию не из конфига",
      isDeepStrictEqual(coreOf(after), coreOf(was)) && draft !== undefined && draft.photos.length === 0
    );
  }

  {
    // Каталог удобств с этапа 7 ведёт админка: правки владельца команда не трогает и не «чинит»
    const db = await clone(applied, "amenities-owner");
    const firstId = clean.categories[0]!.id;
    exec(
      db,
      `INSERT INTO amenities (name, group_key, sort_order) VALUES ('Сейф владельца', 'comfort', 500);
       INSERT INTO room_category_amenities (category_id, amenity_id) SELECT ${q(firstId)}, id FROM amenities WHERE name = 'Сейф владельца';
       UPDATE amenities SET name = name || ' (своё)' WHERE id = (SELECT MIN(id) FROM amenities);
       DELETE FROM room_category_amenities WHERE category_id = ${q(firstId)} AND amenity_id = (SELECT MIN(amenity_id) FROM room_category_amenities WHERE category_id = ${q(firstId)})`
    );
    const amenityTables = () => withDb(db, (x) => [digestTable(x, "amenities"), digestTable(x, "room_category_amenities")].join());
    const was = amenityTables();
    apply(db);
    const run = cli([`--db=${db}`, "--apply"]);
    check(
      "правки владельца в каталоге удобств и выборе категорий перенос не трогает (функция и команда)",
      run.code === 0 && amenityTables() === was,
      run.out.slice(-300)
    );
  }

  // 8. другой отель
  console.log("\nДругой отель (изменённый конфиг и решения):");
  const currentIds = configSources.rooms.map((r) => r.id).join(",");
  for (const [name, sources] of otherHotels()) {
    // Состав категорий задаёт переключение, не команда: «поверх текущего переноса» — только
    // когда категории те же
    // и витрина (её с этапа 9 ведёт переход) та же
    const sameShowcase = isDeepStrictEqual([sources.featured, sources.catalog, sources.care], [configSources.featured, configSources.catalog, configSources.care]);
    // Фото категорий (C7) переход ставит один раз: поверх базы с фото из текущего конфига годится
    // только тот же список и порядок
    const samePhotos = isDeepStrictEqual(
      sources.rooms.map((r) => [r.id, [r.photo, ...r.gallery]]),
      configSources.rooms.map((r) => [r.id, [r.photo, ...r.gallery]])
    );
    const starts: [string, string][] = [["новая база", freshBase]];
    if (sources.rooms.map((r) => r.id).join(",") === currentIds && sameShowcase && samePhotos) starts.push(["поверх текущего переноса", applied]);
    for (const [label, start] of starts) {
      const db = await clone(start, "hotel");
      try {
        if (label === "новая база") switchedFor(db, sources);
        apply(db, sources);
        const rooms = withDb(db, (x) => roomsOf(x, sources.rooms));
        const problems = withDb(db, (x) => verify(x, sources, rooms));
        const repeat = apply(db, sources).total;
        check(`${name} (${label})`, problems.length === 0 && repeat === 0, `${problems.slice(0, 5).join("; ")} повтор: ${repeat}`);
      } catch (e) {
        check(`${name} (${label})`, false, e instanceof Error ? e.message : String(e));
      }
    }
  }

  // 9. отказы: цепочка «переход витрины (этап 9) → команда» на базе до перехода, как на сервере.
  // Отказывает тот, чьих данных касается противоречие, и до своей первой записи
  console.log("\nНедопустимые источники — отказ без записи:");
  const preShowcase = await clone(base, "pre-showcase");
  withDb(preShowcase, beforeShowcase);
  for (const [name, sources] of refusals()) {
    const db = await clone(preShowcase, "refusal");
    const was = withDb(db, fullDigest);
    let who = "";
    let ok = false;
    try {
      withDb(db, (x) => handoffServiceShowcase(x, sources));
      const afterHandoff = withDb(db, fullDigest);
      try {
        apply(db, sources);
      } catch (e) {
        who = String(e).split("\n")[1] ?? "";
        ok = e instanceof BootstrapRefusal && withDb(db, fullDigest) === afterHandoff;
      }
    } catch (e) {
      who = String(e).split("\n")[1] ?? "";
      ok = e instanceof ShowcaseHandoffRefusal && withDb(db, fullDigest) === was;
    }
    check(name, ok, who || "прошло без отказа");
  }
  {
    const db = await clone(freshCopy, "refusal-parts");
    exec(db, "DELETE FROM showcase_placements; DELETE FROM hotel_amenities;");
    const was = withDb(db, fullDigest);
    let error: unknown;
    try {
      apply(db, configSources, ["placements_home"]);
    } catch (e) {
      error = e;
    }
    check("размещения без возможностей и без их части — отказ", error instanceof BootstrapRefusal && withDb(db, fullDigest) === was);
  }
  {
    // Фото категорий (C7) отказывает переход при открытии базы, а не команда: противоречие в
    // конфиге — исключение без единой записи (ни связей, ни метки)
    const broken = structuredClone(configSources);
    broken.rooms[0]!.gallery.push(broken.rooms[0]!.photo);
    const db = await clone(base, "refusal-photos");
    exec(db, "DELETE FROM room_category_media; DELETE FROM legacy_handoff WHERE key = 'room_photos'");
    const was = withDb(db, fullDigest);
    let error: unknown;
    try {
      withDb(db, (x) => handoffRoomPhotos(x, broken));
    } catch (e) {
      error = e;
    }
    check(
      "фото дважды в одной галерее — переход фото отказывает без записи (ни связей, ни метки)",
      error instanceof RoomPhotosHandoffRefusal && withDb(db, fullDigest) === was,
      String(error).split("\n")[1] ?? "без отказа"
    );
  }

  // 9а. отказ касается только своих частей
  console.log("\nОтказ останавливает только свои части:");
  const scoped = (label: string, db: string, sources: ContentSources, cases: [readonly Part[], boolean][]) => {
    for (const [parts, refused] of cases) {
      const was = withDb(db, fullDigest);
      let error: unknown;
      try {
        withDb(db, (x) => runSync(x, sources, parts));
      } catch (e) {
        error = e;
      }
      const ok = refused ? error instanceof BootstrapRefusal && withDb(db, fullDigest) === was : error === undefined;
      check(`${label}: ${parts.join(", ")} — ${refused ? "отказ без записи" : "проходит"}`, ok, error ? String(error).split("\n")[1] ?? "" : "без отказа");
    }
  };
  {
    // Владелец завёл услугу с названием пункта списка (как будет с «Детской кроваткой» в задаче 12)
    // или переименовал свою: названия услуг для разбора конфига — из конфига (этап 9), не отказ
    // Пункт списка «Ещё для вашего комфорта» — из вывода модели: строк этого блока команда с шага C5
    // не пишет, список переносит в единую модель переход C2
    const listed = withDb(applied, (x) => deriveModel(configSources, readLegacy(x), ["placements_catalog"]))
      .placements.filter((p) => p.block === "services_catalog")
      .map((p) => p.ref)
      .find((r) => "hotelAmenity" in r) as { hotelAmenity: string } | undefined;
    const db = await clone(applied, "scoped-service");
    exec(
      db,
      `INSERT INTO services (id, name, description, price, unit, sort_order) VALUES ('svc_scoped', ${q(listed!.hotelAmenity)}, '', 1, 'once', 99);
       UPDATE services SET name = ${q(listed!.hotelAmenity + " ")} WHERE id = ${q(configSources.services[0]!.id)}`
    );
    scoped("услуга владельца с названием пункта списка и переименованная", db, configSources, [
      [PARTS, false],
      [["placements_home"], false],
    ]);
    const pre = await clone(db, "scoped-service-pre");
    withDb(pre, beforeShowcase);
    let error: unknown;
    try {
      withDb(pre, (x) => handoffServiceShowcase(x, configSources));
    } catch (e) {
      error = e;
    }
    check("та же база до перехода витрины: переход проходит", error === undefined, String(error).split("\n")[1] ?? "");
  }
  {
    const broken = structuredClone(configSources);
    broken.rooms[0]!.gallery.push(broken.rooms[0]!.photo);
    const db = await clone(applied, "scoped-photo");
    // Фото категорий команда с C7 не пишет: противоречие в галерее её частей не касается
    scoped("фото дважды в галерее", db, broken, [[PARTS, false]]);
  }
  {
    const broken = structuredClone(configSources);
    const card = broken.featured.find((c) => !c.serviceId && c.image)!;
    card.image = { src: broken.rooms[0]!.photo, alt: "Своя подпись" };
    const db = await clone(applied, "scoped-media");
    scoped("одно фото у номера и у возможности отеля с разными подписями", db, broken, [[["placements_home"], false]]);
  }
  {
    // Подпись карточки услуги — на связи (этап 9): то же фото у номера с другой подписью — не отказ
    const own = structuredClone(configSources);
    const card = own.featured.find((c) => c.serviceId && c.image)!;
    card.image = { src: own.rooms[0]!.photo, alt: "Своя подпись" };
    const db = await clone(applied, "scoped-media-service");
    scoped("одно фото у номера и у карточки услуги с разными подписями", db, own, [[PARTS, false]]);
  }

  // 10. чувствительность обратной сборки
  console.log("\nЧувствительность: каждая порча модели ловится:");
  const firstCat = clean.categories[0]!.id;
  const shownHa = clean.hotelAmenities.find((h) => h.description !== null)?.name ?? clean.hotelAmenities[0]!.name;
  const storedHa = clean.hotelAmenities.find((h) => configSources.decisions.hotelAmenityMerges.some((m) => m.name === h.name && m.variants.some((v) => "store" in v)))?.name;
  const cardSvc = clean.services.find((s) => s.display_name !== null)!.id;
  const plainSvc = clean.services.find((s) => s.display_name === null && !Object.values(clean.placements).some((g) => Object.values(g).some((r) => r.some((x) => "service" in x && x.service === s.id))))?.id;
  const breaks: [string, string][] = [
    ["цена категории", `UPDATE room_categories SET price_per_night = price_per_night + 1 WHERE id = ${q(firstCat)}`],
    ["«в продаже»", `UPDATE room_categories SET is_active = 1 - is_active WHERE id = ${q(firstCat)}`],
    ["порядок фото", `UPDATE room_category_media SET sort_order = 100 - sort_order WHERE category_id = ${q(firstCat)}`],
    ["пропавшее фото", `DELETE FROM room_category_media WHERE category_id = ${q(firstCat)} AND sort_order = (SELECT MAX(sort_order) FROM room_category_media WHERE category_id = ${q(firstCat)})`],
    ["витринное название", `UPDATE services SET display_name = display_name || '!' WHERE id = ${q(cardSvc)}`],
    ["факты карточки", `UPDATE services SET details = '[]' WHERE id = ${q(cardSvc)}`],
    ["название возможности", `UPDATE hotel_amenities SET name = name || '!' WHERE name = ${q(shownHa)}`],
    ["короткий текст возможности", `UPDATE hotel_amenities SET description = NULL WHERE name = ${q(shownHa)}`],
    ["порядок размещений", `UPDATE showcase_placements SET sort_order = 100 - sort_order WHERE block = 'home_care'`],
    ["пропавшее размещение", `DELETE FROM showcase_placements WHERE id = (SELECT MIN(id) FROM showcase_placements)`],
    ["дубль возможности", `INSERT INTO hotel_amenities (name) VALUES (${q(shownHa)})`],
    ["подпись фото карточки услуги (на связи)", `UPDATE service_media SET alt = alt || '!' WHERE alt IS NOT NULL`],
    ["подпись фото возможности отеля", `UPDATE media SET alt = alt || '!' WHERE id IN (SELECT media_id FROM hotel_amenities)`],
    // Категория вне конфига допустима (создана в админке), но перенос её не наполняет
    ["категория вне конфига с фото", `INSERT INTO room_categories (id) VALUES ('extra');
      INSERT INTO room_category_media (category_id, media_id, sort_order) VALUES ('extra', (SELECT MIN(id) FROM media), 0)`],
  ];
  if (storedHa) breaks.push(["сохранённое уточнение формулировки", `UPDATE hotel_amenities SET description = NULL WHERE name = ${q(storedHa)}`]);
  if (plainSvc) breaks.push(["витрина у услуги без карточки", `UPDATE services SET display_name = 'Вдруг' WHERE id = ${q(plainSvc)}`]);
  for (const [name, sql] of breaks) {
    const db = await clone(applied, "break");
    exec(db, sql);
    const problems = withDb(db, (x) => verify(x, configSources, runtimeBefore.rooms, baseState));
    check(name, problems.length > 0, "порча не замечена");
  }

  await checkSharedFeatureMedia(base, fresh);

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
