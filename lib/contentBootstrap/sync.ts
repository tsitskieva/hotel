import type Database from "better-sqlite3";
import {
  BootstrapRefusal,
  deriveModel,
  readLegacy,
  type ContentSources,
  type DesiredModel,
} from "@/lib/contentBootstrap/derive";
import { PARTS, type Part } from "@/lib/contentBootstrap/types";

/**
 * Перенос в новую модель по частям (задача 20, этап 4). Каждая часть пишет только свои таблицы
 * и колонки, на чужие строки лишь ссылается. Часть удаляет из кода тот этап, который первым
 * начинает читать или писать её данные в новой модели, — в том же коммите, где переключается,
 * после финального прогона этой части:
 *
 *   rooms                — удалена на этапе 5: строки room_categories создаёт и переключает
 *                          lib/db/roomCategoriesHandoff.ts при открытии базы
 *   room_photos          — удалена в C7 «Фото категорий номеров»: фото категорий переносит
 *                          lib/db/roomPhotosHandoff.ts при открытии базы тем же выводом модели,
 *                          дальше их ведёт админка (связи room_category_media)
 *   room_amenities       — удалена на этапе 7: каталог удобств наполняет и переключает
 *                          lib/db/roomAmenitiesHandoff.ts при открытии базы
 *   room_feature         — удалена на этапе 8: колонки feature_* категорий и фото блока
 *                          переносит lib/db/roomFeatureHandoff.ts при открытии базы, дальше их
 *                          ведёт админка
 *   service_showcase,    — удалены на этапе 9: витрину услуг, возможности отеля и «Ключевые
 *   hotel_amenities,       услуги» переносит lib/db/serviceShowcaseHandoff.ts при открытии базы
 *   placements_featured    тем же выводом модели (derive.ts), дальше витрину ведёт админка
 *   placements_catalog   — удалена на шаге C5 «Страницы услуг»: список «Ещё для вашего комфорта»
 *                          переносит в единую модель lib/db/servicePublicHandoff.ts (шаг C2) при
 *                          открытии базы тем же выводом модели, дальше его ведёт админка
 *   placements_home      — размещения «Сервиса и заботы»                        → 10
 *
 * Правила, на которых держится независимость:
 * - чужую строку часть не создаёт, не меняет и не удаляет; нужной строки нет — связь пропускается
 *   с предупреждением, а если без неё нельзя — отказ без записи;
 * - изображения оставшаяся часть не пишет вообще (фото категорий, «Главное в номере», карточки
 *   услуг и возможности отеля ведут свои владельцы — переходы и админка).
 *
 * Модуль не импортирует `@/lib/db`: соединение — параметр (правило задачи 19).
 */

export { PARTS, type Part } from "@/lib/contentBootstrap/types";

export interface Changes {
  [table: string]: { inserted: number; updated: number; deleted: number };
}

export interface SyncResult {
  changes: Changes;
  total: number;
  warnings: string[];
  model: DesiredModel;
}

const SHOWCASE_COLUMNS = ["display_name", "detail_description", "card_status", "schedule", "details", "note"] as const;

/** Таблицы, которые новая модель должна уже иметь (этап 3) */
const REQUIRED_TABLES = [
  "media",
  "room_categories",
  "service_media",
  "hotel_amenities",
  "showcase_placements",
  "services",
  "legacy_handoff",
];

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
      `в базе нет структуры этапов 3–5 (${[...missing, ...missingColumns.map((c) => `services.${c}`)].join(", ")}); ` +
        "сначала обновите её обычным запуском: npm run db:ensure-admin",
    ]);
  }
  // Фото и «Главное в номере» привязываются к категориям, которые с этапа 5 создаёт
  // переключение при открытии базы — без него этим частям не к чему привязываться
  if (!db.prepare("SELECT 1 FROM legacy_handoff WHERE key = 'room_overrides'").get()) {
    throw new BootstrapRefusal([
      "категории номеров в базе ещё не переключены (этап 5); сначала обычный запуск: npm run db:ensure-admin",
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
}

/** Возможность по названию; при дублях (грязное состояние) — старшая запись */
function hotelAmenityId(db: Database.Database, name: string): number | undefined {
  const row = db.prepare("SELECT id FROM hotel_amenities WHERE name = ? ORDER BY id LIMIT 1").get(name) as
    | { id: number }
    | undefined;
  return row?.id;
}

const PLACEMENT_BLOCKS: Record<"placements_home", string> = {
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
      `${part}: в базе нет возможностей отеля ${missing.map((m) => `«${m}»`).join(", ")}, а без них размещение не записать ` +
        "(их создаёт переход витрины при открытии базы: npm run db:ensure-admin)",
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

/**
 * Привести выбранные части новой модели к источникам. Вызывать внутри транзакции: снимок старых
 * таблиц и запись должны относиться к одному моменту (см. runSync).
 */
function syncInto(db: Database.Database, sources: ContentSources, parts: Set<Part>): SyncResult {
  assertSchema(db);
  const model = deriveModel(sources, readLegacy(db), parts);
  const w = new Writer(db, parts);

  if (parts.has("placements_home")) syncPlacements(w, model, "placements_home");

  const broken = db.pragma("foreign_key_check") as unknown[];
  if (broken.length > 0) throw new BootstrapRefusal([`после переноса нарушены внешние ключи (${broken.length})`]);

  const total = Object.values(w.changes).reduce((n, c) => n + c.inserted + c.updated + c.deleted, 0);
  return { changes: w.changes, total, warnings: w.warnings, model };
}

/**
 * Одна транзакция BEGIN IMMEDIATE: блокировка записи берётся сразу, снимок services читается
 * под ней — правка админки не проскочит между чтением и записью. Отказ на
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
