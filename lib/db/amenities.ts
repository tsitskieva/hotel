import { db } from "@/lib/db";
import { placeholders } from "@/lib/db/sql";
import {
  ROOM_AMENITY_GROUPS,
  amenityNameKey,
  isRoomAmenityGroup,
  type RoomAmenityGroupKey,
} from "@/lib/roomAmenityGroups";
import type { RoomAmenityCategory } from "@/types";

/**
 * Общий каталог удобств номеров и их связь с категориями (задача 20, этап 7). Единственный
 * писатель таблиц amenities и room_category_amenities после перехода
 * (lib/db/roomAmenitiesHandoff.ts).
 *
 * Модель:
 * - удобство заводится один раз и выбирается в любых категориях; название и группа — общие,
 *   их правка видна во всех категориях сразу;
 * - группа — одна из фиксированных (lib/roomAmenityGroups.ts), иконка — иконка группы; колонка
 *   amenities.icon не используется;
 * - sort_order — порядок удобства внутри его группы, один для всех категорий; порядок групп
 *   фиксирован. Новое удобство и перенесённое в другую группу встают в её конец; пропуски после
 *   удаления и переноса допустимы, равных значений в группе запись не создаёт;
 * - название уникально без учёта регистра и пробелов по краям (`amenityNameKey`). Схема знает
 *   только точное UNIQUE(name), поэтому правило держит запись: проверка и запись — одна
 *   транзакция BEGIN IMMEDIATE. Блокировка записи SQLite одна на файл базы, так что две записи
 *   идут строго по очереди даже из разных процессов, и вторая видит первую;
 * - удалить можно только удобство, не выбранное ни в одной категории, включая черновики.
 */

export interface AmenityUsage {
  id: string;
  name: string | null;
  status: "draft" | "published";
  isActive: boolean;
}

export interface CatalogAmenity {
  id: number;
  name: string;
  group: RoomAmenityGroupKey;
  /** Категории, где выбрано, в «Порядке в списке» */
  categories: AmenityUsage[];
}

const reported = new Set<number>();

/** Строка с группой вне набора (только ручная правка базы): не показывается, но и не роняет страницу */
function knownGroup<T extends { id: number; groupKey: string }>(row: T): row is T & { groupKey: RoomAmenityGroupKey } {
  if (isRoomAmenityGroup(row.groupKey)) return true;
  if (!reported.has(row.id)) {
    reported.add(row.id);
    console.error(`[amenities] удобство ${row.id} в неизвестной группе «${row.groupKey}» — не показано`);
  }
  return false;
}

const GROUP_RANK = new Map(ROOM_AMENITY_GROUPS.map((group, index) => [group.key as string, index]));

// ── Чтение ──────────────────────────────────────────────────────────────────────────────────

/**
 * Удобства опубликованных категорий в форме блока страницы номера: группы в фиксированном
 * порядке, только непустые, внутри — по sort_order. Черновики не читаются.
 */
export function publishedAmenityGroups(): Map<string, RoomAmenityCategory[]> {
  const rows = db
    .prepare(
      `SELECT l.category_id AS categoryId, a.id, a.name, a.group_key AS groupKey
       FROM room_category_amenities l
       JOIN amenities a ON a.id = l.amenity_id
       JOIN room_categories c ON c.id = l.category_id
       WHERE c.status = 'published'
       ORDER BY a.sort_order, a.id`
    )
    .all() as { categoryId: string; id: number; name: string; groupKey: string }[];

  const byCategory = new Map<string, Map<RoomAmenityGroupKey, string[]>>();
  for (const row of rows) {
    if (!knownGroup(row)) continue;
    const groups = byCategory.get(row.categoryId) ?? new Map<RoomAmenityGroupKey, string[]>();
    byCategory.set(row.categoryId, groups);
    groups.set(row.groupKey, [...(groups.get(row.groupKey) ?? []), row.name]);
  }

  const result = new Map<string, RoomAmenityCategory[]>();
  for (const [categoryId, groups] of byCategory) {
    result.set(
      categoryId,
      ROOM_AMENITY_GROUPS.flatMap(({ key, title }) => {
        const items = groups.get(key);
        return items ? [{ icon: key, title, items }] : [];
      })
    );
  }
  return result;
}

/** Каталог для админки: группы в фиксированном порядке, внутри — по sort_order */
export function listAmenityCatalog(): CatalogAmenity[] {
  const rows = (
    db.prepare("SELECT id, name, group_key AS groupKey, sort_order AS sortOrder FROM amenities ORDER BY sort_order, id").all() as {
      id: number;
      name: string;
      groupKey: string;
      sortOrder: number;
    }[]
  ).filter(knownGroup);
  const usage = db
    .prepare(
      `SELECT l.amenity_id AS amenityId, c.id, c.name, c.status, c.is_active AS isActive
       FROM room_category_amenities l JOIN room_categories c ON c.id = l.category_id
       ORDER BY c.sort_order, c.id`
    )
    .all() as { amenityId: number; id: string; name: string | null; status: string; isActive: number }[];
  const byAmenity = new Map<number, AmenityUsage[]>();
  for (const u of usage) {
    byAmenity.set(u.amenityId, [
      ...(byAmenity.get(u.amenityId) ?? []),
      { id: u.id, name: u.name, status: u.status === "published" ? "published" : "draft", isActive: u.isActive === 1 },
    ]);
  }
  return rows
    .sort((a, b) => GROUP_RANK.get(a.groupKey)! - GROUP_RANK.get(b.groupKey)!)
    .map((row) => ({ id: row.id, name: row.name, group: row.groupKey, categories: byAmenity.get(row.id) ?? [] }));
}

/** Выбранные удобства категории (и черновика) */
export function categoryAmenityIds(categoryId: string): number[] {
  return (
    db.prepare("SELECT amenity_id AS id FROM room_category_amenities WHERE category_id = ? ORDER BY amenity_id").all(categoryId) as {
      id: number;
    }[]
  ).map((row) => row.id);
}

/** Выбранные удобства всех категорий: id категории → id удобств */
export function amenityIdsByCategory(): Map<string, number[]> {
  const rows = db
    .prepare("SELECT category_id AS categoryId, amenity_id AS id FROM room_category_amenities ORDER BY amenity_id")
    .all() as { categoryId: string; id: number }[];
  const result = new Map<string, number[]>();
  for (const row of rows) result.set(row.categoryId, [...(result.get(row.categoryId) ?? []), row.id]);
  return result;
}

// ── Запись каталога ─────────────────────────────────────────────────────────────────────────

export interface AmenityRecord {
  id: number;
  name: string;
  group: RoomAmenityGroupKey;
}

export type AmenityWriteResult =
  | { ok: true; amenity: AmenityRecord }
  | { ok: false; error: "not_found" }
  /** Удобство с таким же названием (без учёта регистра и пробелов по краям) уже есть */
  | { ok: false; error: "name_taken"; existing: { name: string; group: RoomAmenityGroupKey } };

/**
 * Только для `npm run check:rooms`: вызывается после проверки уникальности и до записи — проверка
 * вставляет туда задержку, чтобы доказать, что параллельная запись не проскочит. Интерфейс его
 * не передаёт.
 */
export interface AmenityWriteProbe {
  afterNameCheck?: () => void;
}

function nameTaken(name: string, exceptId?: number): AmenityWriteResult | null {
  const key = amenityNameKey(name);
  const rows = db.prepare("SELECT id, name, group_key AS groupKey FROM amenities").all() as {
    id: number;
    name: string;
    groupKey: string;
  }[];
  const clash = rows.find((row) => row.id !== exceptId && amenityNameKey(row.name) === key);
  if (!clash) return null;
  return {
    ok: false,
    error: "name_taken",
    existing: { name: clash.name, group: isRoomAmenityGroup(clash.groupKey) ? clash.groupKey : "comfort" },
  };
}

/** Следующая позиция в конце группы */
function nextInGroup(group: RoomAmenityGroupKey): number {
  return (db.prepare("SELECT COALESCE(MAX(sort_order), -1) + 1 AS next FROM amenities WHERE group_key = ?").get(group) as { next: number }).next;
}

/** Новое удобство — в конец своей группы */
export function createAmenity(input: { name: string; group: RoomAmenityGroupKey }, probe?: AmenityWriteProbe): AmenityWriteResult {
  const name = input.name.trim();
  return db
    .transaction((): AmenityWriteResult => {
      const taken = nameTaken(name);
      probe?.afterNameCheck?.();
      if (taken) return taken;
      const result = db
        .prepare("INSERT INTO amenities (name, group_key, sort_order, updated_at) VALUES (?, ?, ?, datetime('now'))")
        .run(name, input.group, nextInGroup(input.group));
      return { ok: true, amenity: { id: Number(result.lastInsertRowid), name, group: input.group } };
    })
    .immediate();
}

/**
 * Переименовать и (или) перенести в другую группу — для всех категорий сразу. В другой группе
 * удобство встаёт в её конец; без смены группы место не меняется.
 */
export function updateAmenity(
  id: number,
  patch: { name?: string; group?: RoomAmenityGroupKey },
  probe?: AmenityWriteProbe
): AmenityWriteResult {
  return db
    .transaction((): AmenityWriteResult => {
      const row = db.prepare("SELECT id, name, group_key AS groupKey FROM amenities WHERE id = ?").get(id) as
        | { id: number; name: string; groupKey: string }
        | undefined;
      if (!row) return { ok: false, error: "not_found" };
      const name = patch.name?.trim() ?? row.name;
      const group = patch.group ?? (isRoomAmenityGroup(row.groupKey) ? row.groupKey : "comfort");
      const taken = name !== row.name ? nameTaken(name, id) : null;
      probe?.afterNameCheck?.();
      if (taken) return taken;
      const moved = group !== row.groupKey;
      db.prepare(
        `UPDATE amenities SET name = ?, group_key = ?, sort_order = ${moved ? "?" : "sort_order"}, updated_at = datetime('now') WHERE id = ?`
      ).run(...(moved ? [name, group, nextInGroup(group), id] : [name, group, id]));
      return { ok: true, amenity: { id, name, group } };
    })
    .immediate();
}

export type AmenityDeleteResult =
  | { ok: true }
  | { ok: false; error: "not_found" }
  /** Выбрано в категориях — сначала снять его там */
  | { ok: false; error: "in_use"; categories: AmenityUsage[] };

/** Удалить можно только удобство, не выбранное ни в одной категории (включая черновики) */
export function deleteAmenity(id: number): AmenityDeleteResult {
  return db
    .transaction((): AmenityDeleteResult => {
      if (!db.prepare("SELECT 1 FROM amenities WHERE id = ?").get(id)) return { ok: false, error: "not_found" };
      const categories = (
        db
          .prepare(
            `SELECT c.id, c.name, c.status, c.is_active AS isActive
             FROM room_category_amenities l JOIN room_categories c ON c.id = l.category_id
             WHERE l.amenity_id = ? ORDER BY c.sort_order, c.id`
          )
          .all(id) as { id: string; name: string | null; status: string; isActive: number }[]
      ).map((c) => ({ id: c.id, name: c.name, status: c.status === "published" ? ("published" as const) : ("draft" as const), isActive: c.isActive === 1 }));
      if (categories.length > 0) return { ok: false, error: "in_use", categories };
      db.prepare("DELETE FROM amenities WHERE id = ?").run(id);
      return { ok: true };
    })
    .immediate();
}

/**
 * Новый порядок группы целиком: удобства получают позиции 0…n-1, другие группы не меняются.
 * Состав группы изменился с момента открытия страницы — отказ.
 */
export function reorderAmenityGroup(group: RoomAmenityGroupKey, ids: number[]): "ok" | "stale" {
  return db
    .transaction(() => {
      const current = (db.prepare("SELECT id FROM amenities WHERE group_key = ?").all(group) as { id: number }[]).map((r) => r.id);
      const same = ids.length === current.length && new Set(ids).size === ids.length && ids.every((id) => current.includes(id));
      if (!same) return "stale" as const;
      const update = db.prepare("UPDATE amenities SET sort_order = ?, updated_at = datetime('now') WHERE id = ?");
      ids.forEach((id, index) => update.run(index, id));
      return "ok" as const;
    })
    .immediate();
}

// ── Удобства категории ──────────────────────────────────────────────────────────────────────

/** Каких из этих удобств уже нет в каталоге (удалили, пока форма была открыта) */
export function missingAmenities(ids: number[]): number[] {
  if (ids.length === 0) return [];
  const found = new Set(
    (db.prepare(`SELECT id FROM amenities WHERE id IN (${placeholders(ids)})`).all(...ids) as { id: number }[]).map((r) => r.id)
  );
  return ids.filter((id) => !found.has(id));
}

/**
 * Набор удобств категории целиком. Вызывать в транзакции записи категории (lib/db/rooms.ts,
 * updateRoomCategory), после проверки `missingAmenities`.
 */
export function writeCategoryAmenities(categoryId: string, ids: number[]): void {
  db.prepare("DELETE FROM room_category_amenities WHERE category_id = ?").run(categoryId);
  const insert = db.prepare("INSERT INTO room_category_amenities (category_id, amenity_id) VALUES (?, ?)");
  for (const id of new Set(ids)) insert.run(categoryId, id);
}
