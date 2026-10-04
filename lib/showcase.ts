import { db } from "@/lib/db";
import type { FeaturedService, ImageAsset, Service, ServiceStatus } from "@/types";

/**
 * «Ключевые услуги» на странице «Услуги» — из базы (задача 20, этап 9). Строки блока
 * showcase_placements по порядку; блок смешанный: услуга (витрина в services, фото в
 * service_media) или возможность отеля (hotel_amenities — до этапа 10 только читается). Конфиг
 * витрины после перехода не читается (lib/db/serviceShowcaseHandoff.ts). Пишет —
 * lib/db/services.ts.
 */

export interface FeaturedCard {
  card: FeaturedService;
  /**
   * Цена для строки карточки — только у услуги, которая сейчас предлагается гостям: снятая с
   * предложения показывается без цены (её нельзя добавить к заявке)
   */
  price: Pick<Service, "price" | "unit"> | null;
}

interface Row {
  id: number;
  service_id: string | null;
  hotel_amenity_id: number | null;
}

function image(path: string | undefined, alt: string | null | undefined, focal: string | null | undefined, title: string): ImageAsset | undefined {
  if (!path) return undefined;
  // Подпись не задана — подписью служит заголовок карточки
  return { src: path, alt: alt?.trim() ? alt : title, ...(focal ? { focal } : {}) };
}

function details(json: string): string[] {
  return JSON.parse(json) as string[];
}

function serviceCard(id: string): FeaturedCard | null {
  const s = db.prepare("SELECT * FROM services WHERE id = ?").get(id) as
    | {
        id: string;
        name: string;
        price: number;
        unit: Service["unit"];
        is_active: number;
        display_name: string | null;
        detail_description: string | null;
        card_status: string | null;
        schedule: string | null;
        details: string;
        note: string | null;
      }
    | undefined;
  // Без текста карточку не показать (это держит запись, здесь — защитно)
  if (!s || !s.detail_description?.trim()) return null;
  const title = s.display_name?.trim() ? s.display_name : s.name;
  const cover = db
    .prepare(
      `SELECT m.path, m.focal, l.alt FROM service_media l JOIN media m ON m.id = l.media_id
       WHERE l.service_id = ? ORDER BY l.sort_order, l.media_id LIMIT 1`
    )
    .get(id) as { path: string; focal: string | null; alt: string | null } | undefined;
  return {
    card: {
      id: `service-${s.id}`,
      status: (s.card_status as ServiceStatus | null) ?? undefined,
      title,
      description: s.detail_description,
      image: image(cover?.path, cover?.alt, cover?.focal, title),
      schedule: s.schedule ?? undefined,
      details: details(s.details),
      note: s.note ?? undefined,
    },
    price: s.is_active ? { price: s.price, unit: s.unit } : null,
  };
}

function amenityCard(id: number): FeaturedCard | null {
  const h = db
    .prepare(
      `SELECT h.*, m.path, m.alt, m.focal FROM hotel_amenities h LEFT JOIN media m ON m.id = h.media_id WHERE h.id = ?`
    )
    .get(id) as
    | {
        id: number;
        name: string;
        detail_description: string | null;
        card_status: string | null;
        schedule: string | null;
        details: string;
        note: string | null;
        path: string | null;
        alt: string | null;
        focal: string | null;
      }
    | undefined;
  if (!h || !h.detail_description?.trim()) return null;
  return {
    card: {
      id: `amenity-${h.id}`,
      status: (h.card_status as ServiceStatus | null) ?? undefined,
      title: h.name,
      description: h.detail_description,
      image: image(h.path ?? undefined, h.alt, h.focal, h.name),
      schedule: h.schedule ?? undefined,
      details: details(h.details),
      note: h.note ?? undefined,
    },
    price: null,
  };
}

/** Карточки «Ключевых услуг» в порядке блока */
export function getFeaturedCards(): FeaturedCard[] {
  const rows = db
    .prepare("SELECT id, service_id, hotel_amenity_id FROM showcase_placements WHERE block = 'services_featured' AND group_key = '' ORDER BY sort_order, id")
    .all() as Row[];
  return rows.flatMap((row) => {
    const card = row.service_id !== null ? serviceCard(row.service_id) : amenityCard(row.hotel_amenity_id!);
    return card ? [card] : [];
  });
}
