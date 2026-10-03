import type Database from "better-sqlite3";
import type { PlacementRef } from "@/lib/contentBootstrap/derive";

/**
 * Новая модель как она лежит в базе — без внутренних числовых id (media, amenities,
 * hotel_amenities, placements): ссылки заменены путями, названиями и id услуг и категорий.
 * Два состояния с одинаковым слепком — одно и то же содержимое, как бы ни расходились автономера.
 * Нужен команде для отчёта и проверке — для сравнения прогонов.
 */

export interface ModelDump {
  categories: {
    id: string;
    [column: string]: unknown;
    photos: string[];
    amenities: string[];
    feature: { enabled: number; eyebrow: unknown; heading: unknown; text: unknown; media: string | null };
  }[];
  amenities: { name: string; group_key: string; icon: string | null; sort_order: number }[];
  services: {
    id: string;
    display_name: string | null;
    detail_description: string | null;
    card_status: string | null;
    schedule: string | null;
    details: string[];
    note: string | null;
    media: string[];
  }[];
  hotelAmenities: {
    name: string;
    description: string | null;
    detail_description: string | null;
    card_status: string | null;
    schedule: string | null;
    details: string[];
    note: string | null;
    media: string | null;
  }[];
  /** блок → группа → ссылки по порядку */
  placements: Record<string, Record<string, PlacementRef[]>>;
  media: { source: string; path: string; alt: string | null; focal: string | null }[];
}

type Row = Record<string, unknown>;

export function dumpModel(db: Database.Database): ModelDump {
  const mediaPath = new Map(
    (db.prepare("SELECT id, source, path FROM media").all() as { id: number; source: string; path: string }[]).map((m) => [
      m.id,
      `${m.source === "static_demo" ? "" : `${m.source}:`}${m.path}`,
    ])
  );
  const pathOf = (id: unknown) => (id === null || id === undefined ? null : (mediaPath.get(id as number) ?? `?${id}`));
  const hotelAmenityName = new Map(
    (db.prepare("SELECT id, name FROM hotel_amenities").all() as { id: number; name: string }[]).map((a) => [a.id, a.name])
  );

  const categories = (db.prepare("SELECT * FROM room_categories ORDER BY id").all() as Row[]).map((row) => {
    const {
      feature_enabled,
      feature_eyebrow,
      feature_heading,
      feature_text,
      feature_media_id,
      created_at,
      ...rest
    } = row;
    void created_at;
    const id = row.id as string;
    return {
      ...rest,
      id,
      photos: (
        db.prepare("SELECT media_id FROM room_category_media WHERE category_id = ? ORDER BY sort_order, media_id").all(id) as {
          media_id: number;
        }[]
      ).map((r) => pathOf(r.media_id)!),
      amenities: (
        db
          .prepare(
            `SELECT a.name FROM room_category_amenities l JOIN amenities a ON a.id = l.amenity_id
             WHERE l.category_id = ? ORDER BY a.sort_order, a.name`
          )
          .all(id) as { name: string }[]
      ).map((r) => r.name),
      feature: {
        enabled: feature_enabled as number,
        eyebrow: feature_eyebrow,
        heading: feature_heading,
        text: feature_text,
        media: pathOf(feature_media_id),
      },
    };
  });

  const amenities = db
    .prepare("SELECT name, group_key, icon, sort_order FROM amenities ORDER BY sort_order, name")
    .all() as ModelDump["amenities"];

  const services = (
    db
      .prepare(
        "SELECT id, display_name, detail_description, card_status, schedule, details, note FROM services ORDER BY id"
      )
      .all() as Row[]
  ).map((row) => ({
    ...(row as Omit<ModelDump["services"][number], "details" | "media">),
    details: JSON.parse(row.details as string) as string[],
    media: (
      db.prepare("SELECT media_id FROM service_media WHERE service_id = ? ORDER BY sort_order, media_id").all(row.id) as {
        media_id: number;
      }[]
    ).map((r) => pathOf(r.media_id)!),
  }));

  const hotelAmenities = (db.prepare("SELECT * FROM hotel_amenities ORDER BY name, id").all() as Row[]).map((row) => ({
    name: row.name as string,
    description: row.description as string | null,
    detail_description: row.detail_description as string | null,
    card_status: row.card_status as string | null,
    schedule: row.schedule as string | null,
    details: JSON.parse(row.details as string) as string[],
    note: row.note as string | null,
    media: pathOf(row.media_id),
  }));

  const placements: ModelDump["placements"] = {};
  const rows = db
    .prepare("SELECT block, group_key, service_id, hotel_amenity_id FROM showcase_placements ORDER BY block, group_key, sort_order, id")
    .all() as { block: string; group_key: string; service_id: string | null; hotel_amenity_id: number | null }[];
  for (const row of rows) {
    placements[row.block] ??= {};
    placements[row.block]![row.group_key] ??= [];
    placements[row.block]![row.group_key]!.push(
      row.service_id !== null
        ? { service: row.service_id }
        : { hotelAmenity: hotelAmenityName.get(row.hotel_amenity_id!) ?? `?${row.hotel_amenity_id}` }
    );
  }

  const media = db
    .prepare("SELECT source, path, alt, focal FROM media ORDER BY source, path")
    .all() as ModelDump["media"];

  return { categories, amenities, services, hotelAmenities, placements, media };
}
