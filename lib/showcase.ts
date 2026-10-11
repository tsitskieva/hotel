import { formatServiceCost } from "@/components/booking/formatting";
import { db } from "@/lib/db";
import { serviceFactType, type ServiceFactIcon, type ServiceFactKey } from "@/lib/serviceFacts";
import { SERVICE_PUBLIC_LIMITS } from "@/lib/serviceFields";
import type { ImageAsset, ServiceStatus, ServiceUnit } from "@/types";

/**
 * «Ключевые услуги» на странице «Услуги» — из единой модели услуг (задача «Страница услуг», шаг C4):
 * услуги, показанные на сайте ключевыми (public_visible = 1, representation = 'key'), в порядке
 * key_sort_order. Заголовок — display_name или название, текст — detail_description, фото — первое
 * в service_media, статус — card_status, факты — service_facts по порядку. Прежний блок
 * (showcase_placements, hotel_amenities, колонки schedule / details / note) сайт не читает.
 * Состав и порядок пишет lib/db/services.ts (setKeyComposition и правка услуги).
 */

/** Факт на карточке: подпись для чтения с экрана, значение, системная иконка */
export interface KeyServiceFact {
  key: ServiceFactKey;
  label: string;
  value: string;
  icon: ServiceFactIcon;
}

export interface KeyServiceCard {
  id: string;
  title: string;
  description: string;
  image?: ImageAsset;
  status?: ServiceStatus;
  facts: KeyServiceFact[];
}

interface Row {
  id: string;
  name: string;
  price: number;
  unit: ServiceUnit;
  is_active: number;
  display_name: string | null;
  detail_description: string | null;
  card_status: string | null;
}

function factsOf(row: Row): KeyServiceFact[] {
  const facts = db.prepare("SELECT fact_key AS key, value FROM service_facts WHERE service_id = ? ORDER BY sort_order").all(row.id) as {
    key: ServiceFactKey;
    value: string | null;
  }[];
  return facts.flatMap(({ key, value }) => {
    const type = serviceFactType(key);
    // «Стоимость» предлагаемой услуги — из её цены в заявке (бесплатная — «Бесплатно»), иначе — значение владельца
    const shown = type.source === "booking_price" && row.is_active ? formatServiceCost({ price: row.price, unit: row.unit }) : value?.trim();
    return shown ? [{ key, label: type.label, value: shown, icon: type.icon }] : [];
  });
}

function cover(id: string, title: string): ImageAsset | undefined {
  const row = db
    .prepare(
      `SELECT m.path, m.focal, l.alt FROM service_media l JOIN media m ON m.id = l.media_id
       WHERE l.service_id = ? ORDER BY l.sort_order, l.media_id LIMIT 1`
    )
    .get(id) as { path: string; focal: string | null; alt: string | null } | undefined;
  if (!row) return undefined;
  // Подпись фото — у карточки (service_media.alt); не задана — заголовок карточки
  return { src: row.path, alt: row.alt?.trim() ? row.alt : title, ...(row.focal ? { focal: row.focal } : {}) };
}

/**
 * Карточки блока по порядку. Состав 0 или 2–4 держит запись; показанная одна (база в недопустимом
 * состоянии, например после ручной правки) — блока нет, как при 0: одиночная «ключевая» карточка
 * не то, что задумано. Карточка без текста не показывается (его тоже требует запись).
 */
export function getKeyServiceCards(): KeyServiceCard[] {
  const rows = db
    .prepare(
      `SELECT id, name, price, unit, is_active, display_name, detail_description, card_status FROM services
       WHERE public_visible = 1 AND representation = 'key' ORDER BY key_sort_order, id`
    )
    .all() as Row[];
  const cards = rows.flatMap((row): KeyServiceCard[] => {
    if (!row.detail_description?.trim()) return [];
    const title = row.display_name?.trim() ? row.display_name : row.name;
    return [
      {
        id: row.id,
        title,
        description: row.detail_description,
        image: cover(row.id, title),
        status: (row.card_status as ServiceStatus | null) ?? undefined,
        facts: factsOf(row),
      },
    ];
  });
  return cards.length >= SERVICE_PUBLIC_LIMITS.keyMin ? cards : [];
}
