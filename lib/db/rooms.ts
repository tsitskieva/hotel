import { db } from "@/lib/db";
import {
  readRoomBaseline,
  recordMirroredOverride,
  type RoomBaseline,
} from "@/lib/db/roomCategoriesHandoff";

/**
 * Ядро категории номера из room_categories (задача 20, этап 5) — всё, кроме фото, удобств и
 * «Главного в номере»: они до этапов 11, 7 и 8 берутся из конфига (lib/rooms.ts).
 */
export interface RoomCategoryRow {
  id: string;
  slug: string | null;
  is_active: number;
  name: string | null;
  description: string | null;
  long_description: string | null;
  additional_note: string | null;
  tagline: string | null;
  story_heading: string | null;
  capacity: number | null;
  area: number | null;
  layout_detail: string | null;
  layout_label: string | null;
  highlight: string | null;
  signature_value: string | null;
  signature_label: string | null;
  context_label: string | null;
  key_features: string;
  catalog_group: string | null;
  sort_priority: number | null;
  price_per_night: number | null;
  units_count: number | null;
}

/**
 * Опубликованные категории в порядке sort_order. Черновики не попадают никуда: ни на сайт, ни
 * в бронирование, ни в шахматку. Порядок задан явно — порядок строк в базе не используется.
 */
export function listPublishedRoomCategories(): RoomCategoryRow[] {
  return db
    .prepare(
      `SELECT id, slug, is_active, name, description, long_description, additional_note, tagline,
              story_heading, capacity, area, layout_detail, layout_label, highlight, signature_value,
              signature_label, context_label, key_features, catalog_group, sort_priority,
              price_per_night, units_count
       FROM room_categories
       WHERE status = 'published'
       ORDER BY sort_order, id`
    )
    .all() as RoomCategoryRow[];
}

/** Исходные цена и описание категорий, зафиксированные при переключении */
export function getRoomBaseline(): RoomBaseline {
  return readRoomBaseline(db);
}

export interface RoomCoreInput {
  /** null — вернуть исходную цену (зафиксированную при переключении) */
  pricePerNight: number | null;
  /** null — вернуть исходное описание */
  description: string | null;
  isActive: boolean;
}

/** У категории нет исходных значений, а запрос просит к ним вернуться */
export class NoRoomBaselineError extends Error {}

/**
 * Правка существующей админки «Номера и цены»: цена, короткое описание, продажа.
 * Одной транзакцией:
 * - room_categories — источник для сайта, админки и бронирования;
 * - room_overrides — те же поля конкретными значениями (зеркало): откат на код до этапа 5
 *   покажет то же самое, независимо от конфига старого кода;
 * - снимок передачи (legacy_handoff) — чтобы эта запись не была принята за правку старого кода.
 * Возвращает false, если опубликованной категории с таким id нет.
 */
export function saveRoomCore(roomId: string, input: RoomCoreInput): boolean {
  return db
    .transaction(() => {
      const exists = db.prepare("SELECT 1 FROM room_categories WHERE id = ? AND status = 'published'").get(roomId);
      if (!exists) return false;

      const baseline = readRoomBaseline(db)[roomId];
      const pricePerNight = input.pricePerNight ?? baseline?.pricePerNight;
      const description = input.description ?? baseline?.description;
      if (pricePerNight === undefined || description === undefined) throw new NoRoomBaselineError(roomId);

      db.prepare(
        `UPDATE room_categories
         SET price_per_night = @pricePerNight, description = @description, is_active = @isActive,
             updated_at = datetime('now')
         WHERE id = @roomId`
      ).run({ roomId, pricePerNight, description, isActive: input.isActive ? 1 : 0 });

      db.prepare(
        `INSERT INTO room_overrides (room_id, price_per_night, description, is_active)
         VALUES (@roomId, @pricePerNight, @description, @isActive)
         ON CONFLICT (room_id) DO UPDATE SET
           price_per_night = excluded.price_per_night,
           description = excluded.description,
           is_active = excluded.is_active,
           updated_at = datetime('now')`
      ).run({ roomId, pricePerNight, description, isActive: input.isActive ? 1 : 0 });

      recordMirroredOverride(db, roomId, { pricePerNight, description, isActive: input.isActive });
      return true;
    })
    .immediate();
}
