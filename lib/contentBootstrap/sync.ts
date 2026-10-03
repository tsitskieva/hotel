import type Database from "better-sqlite3";
import {
  BootstrapRefusal,
  deriveModel,
  readLegacy,
  type ContentSources,
  type DesiredMedia,
  type DesiredModel,
} from "@/lib/contentBootstrap/derive";
import { PARTS, type Part } from "@/lib/contentBootstrap/types";

/**
 * Перенос в новую модель по частям (задача 20, этап 4). Каждая часть пишет только свои таблицы
 * и колонки, на чужие строки лишь ссылается. Часть удаляет из кода тот этап, который первым
 * начинает читать или писать её данные в новой модели, — в том же коммите, где переключается,
 * после финального прогона этой части:
 *
 *   rooms                — строки room_categories, все колонки кроме feature_*   → этап 5
 *   room_photos          — room_category_media                                  → 5 или 11
 *   room_amenities       — amenities, room_category_amenities                   → 7
 *   room_feature         — колонки feature_* в room_categories                  → 8
 *   service_showcase     — колонки витрины services, service_media              → 9
 *   hotel_amenities      — строки hotel_amenities                               → 10
 *   placements_featured  — размещения «Ключевых услуг»                          → 9 или 10
 *   placements_catalog   — размещения «Ещё для вашего комфорта»                 → 10
 *   placements_home      — размещения «Сервиса и заботы»                        → 10
 *
 * Правила, на которых держится независимость:
 * - чужую строку часть не создаёт, не меняет и не удаляет; нужной строки нет — связь пропускается
 *   с предупреждением, а если без неё нельзя — отказ без записи;
 * - фото, удобства и «Главное в номере» трогают только категории, которые есть в конфиге;
 * - изображение добавляется, если его нет; подпись и кадрирование меняются, только если на него
 *   не ссылается часть вне прогона; ненужное демо-изображение удаляется только в прогоне всех
 *   частей, которые на изображения ссылаются;
 * - строку, на которую ссылается часть вне прогона, не удаляет никто (каскад задел бы чужое).
 *
 * Модуль не импортирует `@/lib/db`: соединение — параметр (правило задачи 19).
 */

export { PARTS, type Part } from "@/lib/contentBootstrap/types";

const STATIC = "static_demo";

export interface Changes {
  [table: string]: { inserted: number; updated: number; deleted: number };
}

export interface SyncResult {
  changes: Changes;
  total: number;
  warnings: string[];
  model: DesiredModel;
}

/** Колонки room_categories части `rooms` — всё, кроме feature_*, created_at, updated_at */
const CATEGORY_COLUMNS = [
  "slug",
  "status",
  "is_active",
  "published_at",
  "name",
  "description",
  "long_description",
  "additional_note",
  "tagline",
  "story_heading",
  "capacity",
  "area",
  "layout_detail",
  "layout_label",
  "highlight",
  "signature_value",
  "signature_label",
  "context_label",
  "key_features",
  "catalog_group",
  "sort_priority",
  "price_per_night",
  "units_count",
] as const;

const SHOWCASE_COLUMNS = ["display_name", "detail_description", "card_status", "schedule", "details", "note"] as const;
const HOTEL_AMENITY_COLUMNS = ["description", "detail_description", "media_id", "card_status", "schedule", "details", "note"] as const;

/** Таблицы, которые новая модель должна уже иметь (этап 3) */
const REQUIRED_TABLES = [
  "media",
  "room_categories",
  "room_category_media",
  "amenities",
  "room_category_amenities",
  "service_media",
  "hotel_amenities",
  "showcase_placements",
  "room_overrides",
  "services",
];

type Row = Record<string, unknown>;

/** Схема этапа 3 на месте — иначе отказ: команда не создаёт и не мигрирует структуру */
export function assertSchema(db: Database.Database): void {
  const tables = new Set(
    (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]).map((t) => t.name)
  );
  const missing = REQUIRED_TABLES.filter((t) => !tables.has(t));
  const columns = tables.has("services")
    ? new Set((db.prepare("PRAGMA table_info(services)").all() as { name: string }[]).map((c) => c.name))
    : new Set<string>();
  const missingColumns = SHOWCASE_COLUMNS.filter((c) => !columns.has(c));
  if (missing.length + missingColumns.length > 0) {
    throw new BootstrapRefusal([
      `в базе нет структуры этапа 3 (${[...missing, ...missingColumns.map((c) => `services.${c}`)].join(", ")}); ` +
        "сначала обновите её обычным запуском: npm run db:ensure-admin",
    ]);
  }
}

class Writer {
  readonly changes: Changes = {};
  readonly warnings: string[] = [];
  constructor(readonly db: Database.Database, readonly parts: Set<Part>) {}

  count(table: string, kind: "inserted" | "updated" | "deleted", n = 1) {
    if (n === 0) return;
    this.changes[table] ??= { inserted: 0, updated: 0, deleted: 0 };
    this.changes[table][kind] += n;
  }

  has(...parts: Part[]): boolean {
    return parts.every((p) => this.parts.has(p));
  }

  /** Кто ссылается на изображение — по частям */
  mediaOwners(id: number): Set<Part> {
    const owners = new Set<Part>();
    const any = (sql: string) => this.db.prepare(sql).get(id) !== undefined;
    if (any("SELECT 1 FROM room_category_media WHERE media_id = ?")) owners.add("room_photos");
    if (any("SELECT 1 FROM room_categories WHERE feature_media_id = ?")) owners.add("room_feature");
    if (any("SELECT 1 FROM service_media WHERE media_id = ?")) owners.add("service_showcase");
    if (any("SELECT 1 FROM hotel_amenities WHERE media_id = ?")) owners.add("hotel_amenities");
    return owners;
  }

  /** Изображение по пути: добавить, если нет; подпись — только если никто вне прогона его не держит */
  media(desired: DesiredMedia): number {
    const row = this.db
      .prepare("SELECT id, alt, focal FROM media WHERE source = ? AND path = ?")
      .get(STATIC, desired.path) as { id: number; alt: string | null; focal: string | null } | undefined;
    if (!row) {
      const result = this.db
        .prepare("INSERT INTO media (source, path, alt, focal) VALUES (?, ?, ?, ?)")
        .run(STATIC, desired.path, desired.alt, desired.focal);
      this.count("media", "inserted");
      return Number(result.lastInsertRowid);
    }
    if (row.alt !== desired.alt || row.focal !== desired.focal) {
      const outside = [...this.mediaOwners(row.id)].filter((p) => !this.parts.has(p));
      if (outside.length > 0) {
        this.warnings.push(
          `подпись изображения ${desired.path} отличается от источника, но его использует ${outside.join(", ")} вне прогона — не меняю`
        );
      } else {
        this.db.prepare("UPDATE media SET alt = ?, focal = ? WHERE id = ?").run(desired.alt, desired.focal, row.id);
        this.count("media", "updated");
      }
    }
    return row.id;
  }

  existingCategories(): Set<string> {
    return new Set((this.db.prepare("SELECT id FROM room_categories").all() as { id: string }[]).map((r) => r.id));
  }
}

/** Упорядоченный набор ссылок (фото категории, фото услуги): привести строки к желаемому списку */
function syncOrderedLinks(
  w: Writer,
  table: "room_category_media" | "service_media",
  ownerColumn: "category_id" | "service_id",
  ownerId: string,
  mediaIds: number[]
) {
  const current = new Map(
    (
      w.db.prepare(`SELECT media_id, sort_order FROM ${table} WHERE ${ownerColumn} = ?`).all(ownerId) as {
        media_id: number;
        sort_order: number;
      }[]
    ).map((r) => [r.media_id, r.sort_order])
  );
  for (const [mediaId] of current) {
    if (!mediaIds.includes(mediaId)) {
      w.db.prepare(`DELETE FROM ${table} WHERE ${ownerColumn} = ? AND media_id = ?`).run(ownerId, mediaId);
      w.count(table, "deleted");
    }
  }
  mediaIds.forEach((mediaId, sortOrder) => {
    const was = current.get(mediaId);
    if (was === undefined) {
      w.db.prepare(`INSERT INTO ${table} (${ownerColumn}, media_id, sort_order) VALUES (?, ?, ?)`).run(ownerId, mediaId, sortOrder);
      w.count(table, "inserted");
    } else if (was !== sortOrder) {
      w.db.prepare(`UPDATE ${table} SET sort_order = ? WHERE ${ownerColumn} = ? AND media_id = ?`).run(sortOrder, ownerId, mediaId);
      w.count(table, "updated");
    }
  });
}

function syncRooms(w: Writer, model: DesiredModel) {
  const desiredIds = new Set(model.categories.map((c) => c.id));
  for (const category of model.categories) {
    const row = w.db.prepare("SELECT * FROM room_categories WHERE id = ?").get(category.id) as Row | undefined;
    if (!row) {
      const columns = ["id", ...CATEGORY_COLUMNS];
      w.db
        .prepare(`INSERT INTO room_categories (${columns.join(", ")}) VALUES (${columns.map((c) => `@${c}`).join(", ")})`)
        .run(category);
      w.count("room_categories", "inserted");
      continue;
    }
    const differ = CATEGORY_COLUMNS.filter((c) => row[c] !== category[c]);
    if (differ.length > 0) {
      w.db
        .prepare(`UPDATE room_categories SET ${differ.map((c) => `${c} = @${c}`).join(", ")} WHERE id = @id`)
        .run(Object.fromEntries([["id", category.id], ...differ.map((c) => [c, category[c]])]));
      w.count("room_categories", "updated");
    }
  }

  // Категории, которой больше нет в конфиге: удаление уносит каскадом фото, удобства и
  // «Главное в номере» — поэтому только в прогоне, где все эти части участвуют
  for (const id of w.existingCategories()) {
    if (desiredIds.has(id)) continue;
    if (!w.has("room_photos", "room_amenities", "room_feature")) {
      w.warnings.push(`категории ${id} нет в конфиге, но без частей фото/удобств/«Главного» её не удаляю`);
      continue;
    }
    w.db.prepare("DELETE FROM room_categories WHERE id = ?").run(id);
    w.count("room_categories", "deleted");
  }
}

function configCategories(w: Writer, model: DesiredModel, what: string): Set<string> {
  const existing = w.existingCategories();
  const present = new Set<string>();
  for (const { id } of model.categories) {
    if (existing.has(id)) present.add(id);
    else w.warnings.push(`${what}: категории ${id} нет в новой модели — не создаю, пропускаю`);
  }
  return present;
}

function syncRoomPhotos(w: Writer, model: DesiredModel) {
  const present = configCategories(w, model, "фото");
  for (const { categoryId, paths } of model.photos) {
    if (!present.has(categoryId)) continue;
    const ids = paths.map((p) => w.media(model.media.get(p)!));
    syncOrderedLinks(w, "room_category_media", "category_id", categoryId, ids);
  }
}

function syncRoomFeature(w: Writer, model: DesiredModel) {
  const present = configCategories(w, model, "«Главное в номере»");
  for (const feature of model.features) {
    if (!present.has(feature.categoryId)) continue;
    const desired = {
      feature_enabled: feature.enabled,
      feature_eyebrow: feature.eyebrow,
      feature_heading: feature.heading,
      feature_text: feature.text,
      feature_media_id: feature.mediaPath ? w.media(model.media.get(feature.mediaPath)!) : null,
    };
    const row = w.db
      .prepare(
        "SELECT feature_enabled, feature_eyebrow, feature_heading, feature_text, feature_media_id FROM room_categories WHERE id = ?"
      )
      .get(feature.categoryId) as Row;
    const differ = (Object.keys(desired) as (keyof typeof desired)[]).filter((c) => row[c] !== desired[c]);
    if (differ.length > 0) {
      w.db
        .prepare(`UPDATE room_categories SET ${differ.map((c) => `${c} = @${c}`).join(", ")} WHERE id = @id`)
        .run({ id: feature.categoryId, ...Object.fromEntries(differ.map((c) => [c, desired[c]])) });
      w.count("room_categories", "updated");
    }
  }
}

function syncRoomAmenities(w: Writer, model: DesiredModel) {
  const ids = new Map<string, number>();
  for (const amenity of model.amenities) {
    const row = w.db.prepare("SELECT id, group_key, icon, sort_order FROM amenities WHERE name = ?").get(amenity.name) as
      | { id: number; group_key: string; icon: string | null; sort_order: number }
      | undefined;
    if (!row) {
      const result = w.db
        .prepare("INSERT INTO amenities (name, group_key, icon, sort_order) VALUES (?, ?, ?, ?)")
        .run(amenity.name, amenity.group_key, amenity.icon, amenity.sort_order);
      w.count("amenities", "inserted");
      ids.set(amenity.name, Number(result.lastInsertRowid));
      continue;
    }
    ids.set(amenity.name, row.id);
    if (row.group_key !== amenity.group_key || row.icon !== amenity.icon || row.sort_order !== amenity.sort_order) {
      w.db
        .prepare("UPDATE amenities SET group_key = ?, icon = ?, sort_order = ? WHERE id = ?")
        .run(amenity.group_key, amenity.icon, amenity.sort_order, row.id);
      w.count("amenities", "updated");
    }
  }

  const present = configCategories(w, model, "удобства");
  for (const { categoryId, names } of model.amenityLinks) {
    if (!present.has(categoryId)) continue;
    const want = new Set(names.map((n) => ids.get(n)!));
    const have = new Set(
      (w.db.prepare("SELECT amenity_id FROM room_category_amenities WHERE category_id = ?").all(categoryId) as {
        amenity_id: number;
      }[]).map((r) => r.amenity_id)
    );
    for (const id of have) {
      if (!want.has(id)) {
        w.db.prepare("DELETE FROM room_category_amenities WHERE category_id = ? AND amenity_id = ?").run(categoryId, id);
        w.count("room_category_amenities", "deleted");
      }
    }
    for (const id of want) {
      if (!have.has(id)) {
        w.db.prepare("INSERT INTO room_category_amenities (category_id, amenity_id) VALUES (?, ?)").run(categoryId, id);
        w.count("room_category_amenities", "inserted");
      }
    }
  }

  // Удобство, которого больше нет в конфиге, — только если ни одна категория его не держит
  const desired = new Set(model.amenities.map((a) => a.name));
  const stale = w.db.prepare("SELECT id, name FROM amenities").all() as { id: number; name: string }[];
  for (const { id, name } of stale) {
    if (desired.has(name)) continue;
    if (w.db.prepare("SELECT 1 FROM room_category_amenities WHERE amenity_id = ?").get(id)) {
      w.warnings.push(`удобства «${name}» нет в конфиге, но его держит категория вне конфига — не удаляю`);
      continue;
    }
    w.db.prepare("DELETE FROM amenities WHERE id = ?").run(id);
    w.count("amenities", "deleted");
  }
}

function syncServiceShowcase(w: Writer, model: DesiredModel) {
  for (const service of model.services) {
    const row = w.db.prepare(`SELECT ${SHOWCASE_COLUMNS.join(", ")} FROM services WHERE id = ?`).get(service.serviceId) as
      | Row
      | undefined;
    // Снимок услуг прочитан в этой же транзакции, поэтому строка есть
    if (!row) continue;
    const desired: Row = { ...service, details: JSON.stringify(service.details) };
    const differ = SHOWCASE_COLUMNS.filter((c) => row[c] !== desired[c]);
    if (differ.length > 0) {
      // updated_at не трогаем: это момент правки администратором, а не переноса
      w.db
        .prepare(`UPDATE services SET ${differ.map((c) => `${c} = @${c}`).join(", ")} WHERE id = @id`)
        .run({ id: service.serviceId, ...Object.fromEntries(differ.map((c) => [c, desired[c]])) });
      w.count("services", "updated");
    }
    const ids = service.mediaPaths.map((p) => w.media(model.media.get(p)!));
    syncOrderedLinks(w, "service_media", "service_id", service.serviceId, ids);
  }
}

/** Возможность по названию; при дублях (грязное состояние) — старшая запись */
function hotelAmenityId(db: Database.Database, name: string): number | undefined {
  const row = db.prepare("SELECT id FROM hotel_amenities WHERE name = ? ORDER BY id LIMIT 1").get(name) as
    | { id: number }
    | undefined;
  return row?.id;
}

function syncHotelAmenities(w: Writer, model: DesiredModel) {
  for (const amenity of model.hotelAmenities) {
    const desired: Row = {
      description: amenity.description,
      detail_description: amenity.detail_description,
      media_id: amenity.mediaPath ? w.media(model.media.get(amenity.mediaPath)!) : null,
      card_status: amenity.card_status,
      schedule: amenity.schedule,
      details: JSON.stringify(amenity.details),
      note: amenity.note,
    };
    const id = hotelAmenityId(w.db, amenity.name);
    if (id === undefined) {
      w.db
        .prepare(
          `INSERT INTO hotel_amenities (name, ${HOTEL_AMENITY_COLUMNS.join(", ")})
           VALUES (@name, ${HOTEL_AMENITY_COLUMNS.map((c) => `@${c}`).join(", ")})`
        )
        .run({ name: amenity.name, ...desired });
      w.count("hotel_amenities", "inserted");
      continue;
    }
    const row = w.db.prepare("SELECT * FROM hotel_amenities WHERE id = ?").get(id) as Row;
    const differ = HOTEL_AMENITY_COLUMNS.filter((c) => row[c] !== desired[c]);
    if (differ.length > 0) {
      w.db
        .prepare(`UPDATE hotel_amenities SET ${differ.map((c) => `${c} = @${c}`).join(", ")} WHERE id = @id`)
        .run({ id, ...Object.fromEntries(differ.map((c) => [c, desired[c]])) });
      w.count("hotel_amenities", "updated");
    }
  }
}

/** После размещений: удалить ненужные возможности, на которые больше никто не ссылается */
function pruneHotelAmenities(w: Writer, model: DesiredModel) {
  const keep = new Set(model.hotelAmenities.map((a) => hotelAmenityId(w.db, a.name)));
  const rows = w.db.prepare("SELECT id, name FROM hotel_amenities").all() as { id: number; name: string }[];
  for (const { id, name } of rows) {
    if (keep.has(id)) continue;
    if (w.db.prepare("SELECT 1 FROM showcase_placements WHERE hotel_amenity_id = ?").get(id)) {
      w.warnings.push(`возможности «${name}» нет в источниках, но её показывает блок вне прогона — не удаляю`);
      continue;
    }
    w.db.prepare("DELETE FROM hotel_amenities WHERE id = ?").run(id);
    w.count("hotel_amenities", "deleted");
  }
}

const PLACEMENT_BLOCKS: Record<"placements_featured" | "placements_catalog" | "placements_home", string> = {
  placements_featured: "services_featured",
  placements_catalog: "services_catalog",
  placements_home: "home_care",
};

function syncPlacements(w: Writer, model: DesiredModel, part: keyof typeof PLACEMENT_BLOCKS) {
  const block = PLACEMENT_BLOCKS[part];
  const missing: string[] = [];
  const desired = model.placements
    .filter((p) => p.block === block)
    .map((p) => {
      if ("service" in p.ref) return { ...p, service_id: p.ref.service, hotel_amenity_id: null };
      const id = hotelAmenityId(w.db, p.ref.hotelAmenity);
      if (id === undefined) missing.push(p.ref.hotelAmenity);
      return { ...p, service_id: null, hotel_amenity_id: id ?? null };
    });
  if (missing.length > 0) {
    throw new BootstrapRefusal([
      `${part}: в новой модели нет возможностей отеля ${missing.map((m) => `«${m}»`).join(", ")}, а без них размещение не записать`,
    ]);
  }

  const key = (p: { group_key: string; service_id: string | null; hotel_amenity_id: number | null }) =>
    `${p.group_key}|${p.service_id ?? ""}|${p.hotel_amenity_id ?? ""}`;
  const current = w.db
    .prepare("SELECT id, group_key, service_id, hotel_amenity_id, sort_order FROM showcase_placements WHERE block = ?")
    .all(block) as { id: number; group_key: string; service_id: string | null; hotel_amenity_id: number | null; sort_order: number }[];
  const wanted = new Map(desired.map((p) => [key(p), p]));
  for (const row of current) {
    if (!wanted.has(key(row))) {
      w.db.prepare("DELETE FROM showcase_placements WHERE id = ?").run(row.id);
      w.count("showcase_placements", "deleted");
    }
  }
  const byKey = new Map(current.map((row) => [key(row), row]));
  for (const p of desired) {
    const row = byKey.get(key(p));
    if (!row) {
      w.db
        .prepare(
          "INSERT INTO showcase_placements (block, group_key, service_id, hotel_amenity_id, sort_order) VALUES (?, ?, ?, ?, ?)"
        )
        .run(block, p.group_key, p.service_id, p.hotel_amenity_id, p.sort_order);
      w.count("showcase_placements", "inserted");
    } else if (row.sort_order !== p.sort_order) {
      w.db.prepare("UPDATE showcase_placements SET sort_order = ? WHERE id = ?").run(p.sort_order, row.id);
      w.count("showcase_placements", "updated");
    }
  }
}

/** Демо-изображения, на которые никто не ссылается и которые не нужны, — только в полном по изображениям прогоне */
function pruneMedia(w: Writer) {
  if (!w.has("room_photos", "room_feature", "service_showcase", "hotel_amenities")) return;
  const rows = w.db.prepare("SELECT id FROM media WHERE source = ?").all(STATIC) as { id: number }[];
  for (const { id } of rows) {
    // Все части, ссылающиеся на изображения, уже в прогоне: нужное к этому моменту привязано
    if (w.mediaOwners(id).size > 0) continue;
    w.db.prepare("DELETE FROM media WHERE id = ?").run(id);
    w.count("media", "deleted");
  }
}

/**
 * Привести выбранные части новой модели к источникам. Вызывать внутри транзакции: снимок старых
 * таблиц и запись должны относиться к одному моменту (см. runSync).
 */
function syncInto(db: Database.Database, sources: ContentSources, parts: Set<Part>): SyncResult {
  assertSchema(db);
  const model = deriveModel(sources, readLegacy(db), parts);
  const w = new Writer(db, parts);

  if (parts.has("rooms")) syncRooms(w, model);
  if (parts.has("room_photos")) syncRoomPhotos(w, model);
  if (parts.has("room_feature")) syncRoomFeature(w, model);
  if (parts.has("room_amenities")) syncRoomAmenities(w, model);
  if (parts.has("service_showcase")) syncServiceShowcase(w, model);
  if (parts.has("hotel_amenities")) syncHotelAmenities(w, model);
  for (const part of ["placements_featured", "placements_catalog", "placements_home"] as const) {
    if (parts.has(part)) syncPlacements(w, model, part);
  }
  if (parts.has("hotel_amenities")) pruneHotelAmenities(w, model);
  pruneMedia(w);

  const broken = db.pragma("foreign_key_check") as unknown[];
  if (broken.length > 0) throw new BootstrapRefusal([`после переноса нарушены внешние ключи (${broken.length})`]);

  const total = Object.values(w.changes).reduce((n, c) => n + c.inserted + c.updated + c.deleted, 0);
  return { changes: w.changes, total, warnings: w.warnings, model };
}

/**
 * Одна транзакция BEGIN IMMEDIATE: блокировка записи берётся сразу, снимок room_overrides и
 * services читается под ней — правка админки не проскочит между чтением и записью. Отказ на
 * любом шаге откатывает всё: частично записанного результата не бывает.
 */
export function runSync(db: Database.Database, sources: ContentSources, parts: Iterable<Part> = PARTS): SyncResult {
  const selected = new Set(parts);
  return db.transaction(() => syncInto(db, sources, selected)).immediate();
}

export function parseParts(value: string | undefined): Part[] {
  if (!value) return [...PARTS];
  const names = value.split(",").map((s) => s.trim()).filter(Boolean);
  const unknown = names.filter((n) => !(PARTS as readonly string[]).includes(n));
  if (unknown.length > 0) throw new BootstrapRefusal([`неизвестные части: ${unknown.join(", ")}; есть: ${PARTS.join(", ")}`]);
  return names as Part[];
}
