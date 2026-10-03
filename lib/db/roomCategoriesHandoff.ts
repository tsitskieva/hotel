import type Database from "better-sqlite3";
import { siteConfig } from "@/config/site.config";
import type { Room } from "@/types";

/**
 * Переключение ядра категорий номеров на room_categories и передача правок старого кода
 * (задача 20, этап 5). Вызывается из lib/db.ts при каждом открытии базы, как firstRun.ts, и
 * по той же причине НЕ ИМПОРТИРУЕТ `@/lib/db`: соединение — параметр.
 *
 * Состояние — таблица legacy_handoff:
 * - 'room_overrides' — снимок room_overrides, каким его в последний раз оставил новый код;
 * - 'room_baseline' — исходные цена и описание категорий на момент переключения.
 *
 * Снимка нет — база ещё не переключена (или новая). Тогда один раз: категории из конфига с
 * действующими правками администратора из room_overrides (тот же перенос, что часть `rooms`
 * этапа 4), исходные значения, снимок. Это и есть переключение; на новой базе — первое
 * наполнение. Дальше конфиг ядро категорий не задаёт.
 *
 * Снимок есть — конфиг не читается. room_overrides после переключения меняет только код до
 * этапа 5: новый пишет его сам и в той же транзакции обновляет снимок (lib/db/rooms.ts). Поэтому
 * отличие от снимка — это правка старого кода, которую нельзя потерять:
 * - на сервере `next build` открывает боевую базу и переключает её, пока работает старый релиз;
 *   правку, сделанную в старой админке до перезапуска, переносит следующее открытие базы
 *   (`db:ensure-admin` при выкладке или новый процесс сайта после перезапуска);
 * - после отката на старый код и обратной выкладки так же переносятся правки, сделанные в
 *   старой админке за время отката.
 * Переносятся только отличающиеся поля (цена, описание, продажа). NULL у старого кода значит
 * «исходное значение» — берётся из 'room_baseline', а не из конфига: правка конфига после
 * переключения смысла «исходного» не меняет.
 *
 * Сравнение и запись — одной транзакцией BEGIN IMMEDIATE: базу разом открывают воркеры сборки,
 * `db:ensure-admin` рядом с работающим сайтом. Сначала — проверка без блокировки: на
 * переключённой базе без правок старого кода ничего не пишется. Отказ на любом шаге откатывает
 * всё и роняет открытие базы: полупереключённой базы не бывает.
 */

const SNAPSHOT_KEY = "room_overrides";
const BASELINE_KEY = "room_baseline";

/** Три поля, которые меняет админка; формат room_overrides */
export interface LegacyRoomFields {
  pricePerNight: number | null;
  description: string | null;
  isActive: boolean;
}

export type OverridesSnapshot = Record<string, LegacyRoomFields>;

/** Исходные значения категории — к ним возвращает «Вернуть исходные» */
export interface RoomBaselineEntry {
  pricePerNight: number;
  description: string;
}

export type RoomBaseline = Record<string, RoomBaselineEntry>;

/** Строки нет — у старого кода это «всё исходное, в продаже» */
const NO_OVERRIDE: LegacyRoomFields = { pricePerNight: null, description: null, isActive: true };

export function readHandoff<T>(database: Database.Database, key: string): T | undefined {
  const row = database.prepare("SELECT value FROM legacy_handoff WHERE key = ?").get(key) as
    | { value: string }
    | undefined;
  return row ? (JSON.parse(row.value) as T) : undefined;
}

export function writeHandoff(database: Database.Database, key: string, value: unknown): void {
  database
    .prepare(
      `INSERT INTO legacy_handoff (key, value) VALUES (?, ?)
       ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')`
    )
    .run(key, JSON.stringify(value));
}

export function readRoomBaseline(database: Database.Database): RoomBaseline {
  return readHandoff<RoomBaseline>(database, BASELINE_KEY) ?? {};
}

/**
 * Новый код записал в room_overrides поля категории (зеркало): то же самое — в снимок, иначе
 * следующее открытие базы приняло бы собственную запись за правку старого кода.
 * Вызывать в транзакции записи.
 */
export function recordMirroredOverride(database: Database.Database, roomId: string, fields: LegacyRoomFields): void {
  const snapshot = readHandoff<OverridesSnapshot>(database, SNAPSHOT_KEY) ?? {};
  snapshot[roomId] = fields;
  writeHandoff(database, SNAPSHOT_KEY, sortKeys(snapshot));
}

function sortKeys<T>(record: Record<string, T>): Record<string, T> {
  return Object.fromEntries(Object.entries(record).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}

function readOverrides(database: Database.Database): OverridesSnapshot {
  const rows = database
    .prepare("SELECT room_id, price_per_night, description, is_active FROM room_overrides ORDER BY room_id")
    .all() as { room_id: string; price_per_night: number | null; description: string | null; is_active: number }[];
  return Object.fromEntries(
    rows.map((row) => [
      row.room_id,
      { pricePerNight: row.price_per_night, description: row.description, isActive: Boolean(row.is_active) },
    ])
  );
}

type Field = keyof LegacyRoomFields;
const FIELDS: Field[] = ["pricePerNight", "description", "isActive"];

/** Поля, которые старый код поменял после снимка: id → список полей */
function legacyChanges(snapshot: OverridesSnapshot, current: OverridesSnapshot): Map<string, Field[]> {
  const changes = new Map<string, Field[]>();
  for (const id of new Set([...Object.keys(snapshot), ...Object.keys(current)])) {
    const before = snapshot[id] ?? NO_OVERRIDE;
    const after = current[id] ?? NO_OVERRIDE;
    const fields = FIELDS.filter((field) => before[field] !== after[field]);
    if (fields.length > 0) changes.set(id, fields);
  }
  return changes;
}

/** Строка категории из конфига и действующей правки — как показывал её код до этапа 5 */
function categoryRow(room: Room, override: LegacyRoomFields | undefined, sortOrder: number) {
  return {
    id: room.id,
    // Публичный адрес — /rooms/<slug>; у категорий из конфига он равен id, как был
    slug: room.id,
    status: "published",
    is_active: (override?.isActive ?? true) ? 1 : 0,
    // Момент публикации неизвестен — не выдумывается
    published_at: null,
    name: room.name,
    description: override?.description ?? room.description,
    long_description: room.longDescription,
    additional_note: room.additionalNote,
    tagline: room.tagline,
    story_heading: room.storyHeading,
    capacity: room.capacity,
    area: room.area,
    layout_detail: room.layoutDetail,
    layout_label: room.layoutLabel,
    highlight: room.highlight,
    signature_value: room.signature.value,
    signature_label: room.signature.label,
    context_label: room.contextLabel,
    key_features: JSON.stringify(room.keyFeatures),
    catalog_group: room.group ?? null,
    sort_priority: room.sortPriority ?? null,
    price_per_night: override?.pricePerNight ?? room.pricePerNight,
    units_count: room.unitsCount,
    sort_order: sortOrder,
  };
}

/** Первое переключение: категории конфига + действующие правки, исходные значения, снимок */
function switchToCategories(database: Database.Database, rooms: Room[]): string[] {
  const log: string[] = [];
  const ids = rooms.map((room) => room.id);
  const repeated = ids.filter((id, index) => ids.indexOf(id) !== index);
  if (repeated.length > 0) {
    throw new Error(`[rooms] категория ${[...new Set(repeated)].join(", ")} указана в конфиге дважды — переключение остановлено`);
  }

  const overrides = readOverrides(database);
  const rows = rooms.map((room, index) => categoryRow(room, overrides[room.id], index));
  const columns = Object.keys(rows[0] ?? { id: "" });
  const upsert = database.prepare(
    `INSERT INTO room_categories (${columns.join(", ")}) VALUES (${columns.map((c) => `@${c}`).join(", ")})
     ON CONFLICT (id) DO UPDATE SET ${columns
       .filter((c) => c !== "id")
       .map((c) => `${c} = excluded.${c}`)
       .join(", ")}`
  );
  for (const row of rows) upsert.run(row);
  log.push(`категорий из конфига: ${rows.length}, с правками администратора: ${rooms.filter((r) => overrides[r.id]).length}`);

  const stray = (database.prepare("SELECT id FROM room_categories ORDER BY id").all() as { id: string }[])
    .map((r) => r.id)
    .filter((id) => !ids.includes(id));
  if (stray.length > 0) log.push(`категории не из конфига оставлены как есть: ${stray.join(", ")}`);
  for (const id of Object.keys(overrides)) {
    if (!ids.includes(id)) log.push(`правка для категории ${id}, которой нет в конфиге, не применяется (как и раньше)`);
  }

  // Исходные значения пишутся один раз: если они уже есть, их не меняет и повторное переключение
  if (readHandoff(database, BASELINE_KEY) === undefined) {
    writeHandoff(
      database,
      BASELINE_KEY,
      sortKeys(Object.fromEntries(rooms.map((room) => [room.id, { pricePerNight: room.pricePerNight, description: room.description }])))
    );
  }
  writeHandoff(database, SNAPSHOT_KEY, overrides);
  return log;
}

/** Перенос правок старого кода по отличию от снимка */
function importLegacyChanges(database: Database.Database, snapshot: OverridesSnapshot): string[] {
  const current = readOverrides(database);
  const changes = legacyChanges(snapshot, current);
  const baseline = readRoomBaseline(database);
  const log: string[] = [];
  const exists = database.prepare("SELECT 1 FROM room_categories WHERE id = ?");
  const column: Record<Field, string> = {
    pricePerNight: "price_per_night",
    description: "description",
    isActive: "is_active",
  };

  for (const [id, fields] of changes) {
    if (!exists.get(id)) {
      log.push(`правка старого кода для категории ${id}, которой нет в базе, не применяется`);
      continue;
    }
    const value = current[id] ?? NO_OVERRIDE;
    const set: Record<string, unknown> = {};
    for (const field of fields) {
      if (field === "isActive") {
        set[column.isActive] = value.isActive ? 1 : 0;
        continue;
      }
      const resolved = value[field] ?? baseline[id]?.[field];
      if (resolved === undefined) {
        log.push(`категория ${id}: старый код вернул «${field}» к исходному, а исходного значения нет — поле не меняю`);
        continue;
      }
      set[column[field]] = resolved;
    }
    const assignments = Object.keys(set);
    if (assignments.length === 0) continue;
    database
      .prepare(
        `UPDATE room_categories SET ${assignments.map((c) => `${c} = @${c}`).join(", ")}, updated_at = datetime('now') WHERE id = @id`
      )
      .run({ id, ...set });
    log.push(`категория ${id}: перенесена правка старого кода (${assignments.join(", ")})`);
  }

  writeHandoff(database, SNAPSHOT_KEY, current);
  return log;
}

function sameSnapshot(a: OverridesSnapshot, b: OverridesSnapshot): boolean {
  return legacyChanges(a, b).size === 0 && Object.keys(a).length === Object.keys(b).length;
}

/**
 * Переключить базу, если она ещё не переключена, иначе перенести правки старого кода.
 * `rooms` — источник для первого переключения; по умолчанию конфиг этого отеля (параметр —
 * для проверки `npm run check:rooms`).
 */
export function handoffRoomCategories(database: Database.Database, rooms: Room[] = siteConfig.rooms): void {
  const pending = () => {
    const snapshot = readHandoff<OverridesSnapshot>(database, SNAPSHOT_KEY);
    return snapshot === undefined || !sameSnapshot(snapshot, readOverrides(database));
  };
  if (!pending()) return;

  const log = database
    .transaction(() => {
      // Повторно под блокировкой: другой процесс мог сделать это раньше
      const snapshot = readHandoff<OverridesSnapshot>(database, SNAPSHOT_KEY);
      if (snapshot === undefined) return ["переключение на room_categories", ...switchToCategories(database, rooms)];
      if (sameSnapshot(snapshot, readOverrides(database))) return [];
      return importLegacyChanges(database, snapshot);
    })
    .immediate();

  if (log.length > 0) console.info(`[rooms] ${log.join("; ")}`);
}
