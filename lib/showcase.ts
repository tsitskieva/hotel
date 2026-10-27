import { formatServiceCost } from "@/components/booking/formatting";
import { db } from "@/lib/db";
import { listServiceCategories } from "@/lib/db/serviceCategories";
import type { ServiceCategoryKey } from "@/lib/serviceCategories";
import { serviceFactType, type ServiceFactIcon, type ServiceFactKey } from "@/lib/serviceFacts";
import { SERVICE_PUBLIC_LIMITS, type ServicePopupAction } from "@/lib/serviceFields";
import type { ImageAsset, ServiceCategoryIcon, ServiceStatus, ServiceUnit } from "@/types";

/**
 * «Ключевые услуги» на странице «Услуги» — из единой модели услуг (задача «Страница услуг», шаг C4):
 * услуги, показанные на сайте ключевыми (public_visible = 1, representation = 'key'), в порядке
 * key_sort_order. Заголовок — display_name или название, текст — detail_description, фото — первое
 * в service_media, статус — card_status, факты — service_facts по порядку. Прежний блок
 * (showcase_placements, hotel_amenities, колонки schedule / details / note) сайт не читает.
 * Состав и порядок пишет lib/db/services.ts (setKeyComposition и правка услуги).
 * Подробности (окно) читает только список обычных услуг.
 */

/** Факт на карточке: подпись для чтения с экрана, значение, системная иконка */
export interface KeyServiceFact {
  key: ServiceFactKey;
  label: string;
  value: string;
  icon: ServiceFactIcon;
}

/**
 * Подробности услуги в окне на странице «Услуги» (шаг C6) — только у обычной (у ключевой окна нет).
 * Есть, только если владелец включил подробности (popup_enabled) и задал их текст (его требует
 * запись). Заголовок, фото, статус и факты — те же, что у услуги на сайте; текст — свой
 * (popup_description), не текст карточки: тизер ключевой в окне не повторяется.
 *
 * Фото: `image` — главное (первое в списке услуги, как на карточке); `images` — весь список услуги
 * в порядке владельца с подписью каждой связи, главное первым. В окне фото листаются, пока их
 * больше одного. Это публичные поля (адрес, подпись, кадрирование): идентификаторы и размеры
 * из админской модели в окно не передаются. Нет фото — `image` нет, `images` пуст.
 */
export interface ServicePopup {
  title: string;
  description: string;
  image?: ImageAsset;
  images: ImageAsset[];
  status?: ServiceStatus;
  facts: KeyServiceFact[];
  action: ServicePopupAction;
}

/**
 * Карточка ключевой услуги: фото, статус, заголовок, короткий текст целиком и до keyCardFacts фактов.
 * Окна подробностей у ключевой нет — карточка ничего не открывает, что бы ни хранила услуга в колонках
 * подробностей (они нужны только обычной; вернув услуге «Обычную», владелец найдёт их на месте)
 */
export interface KeyServiceCard {
  id: string;
  title: string;
  description: string;
  image?: ImageAsset;
  status?: ServiceStatus;
  /** Первые SERVICE_PUBLIC_LIMITS.keyCardFacts фактов услуги (у прежних карточек с большим набором — остальные не показываются, но хранятся) */
  facts: KeyServiceFact[];
}

/** Колонки подробностей — общие у читателей ключевых и обычных */
const POPUP_COLUMNS = "popup_enabled, popup_description, popup_action";

interface PopupRow {
  popup_enabled: number;
  popup_description: string | null;
  popup_action: string;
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

/**
 * Факты услуги на сайте по порядку владельца. `table` — набор: факты услуги (карточка, окно,
 * первый экран расширенной) или «Полезно знать» расширенной (C8) — тот же справочник и правила
 */
export function factsOf(
  row: Pick<Row, "id" | "price" | "unit" | "is_active">,
  table: "service_facts" | "service_info_facts" = "service_facts"
): KeyServiceFact[] {
  const facts = db.prepare(`SELECT fact_key AS key, value FROM ${table} WHERE service_id = ? ORDER BY sort_order`).all(row.id) as {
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

/**
 * Все фото услуги в порядке владельца (service_media.sort_order): первое — обложка карточки, весь
 * список — в окне подробностей. Подпись — у связи (service_media.alt), не задана — заголовок карточки
 */
function photosOf(id: string, title: string): ImageAsset[] {
  const rows = db
    .prepare(
      `SELECT m.path, m.focal, l.alt FROM service_media l JOIN media m ON m.id = l.media_id
       WHERE l.service_id = ? ORDER BY l.sort_order, l.media_id`
    )
    .all(id) as { path: string; focal: string | null; alt: string | null }[];
  return rows.map((row) => ({ src: row.path, alt: row.alt?.trim() ? row.alt : title, ...(row.focal ? { focal: row.focal } : {}) }));
}

/**
 * Подробности услуги (шаг C6): только у включённых и с текстом. Факты — те же, что у карточки
 * (factsOf: порядок владельца, «Стоимость» из цены заявки — «Бесплатно» у бесплатной), фото —
 * весь список услуги (главное — обложка), статус — card_status. Действие — из справочника
 * (none / contact), неизвестное — none
 */
function popupOf(row: Row & PopupRow, title: string, photos: ImageAsset[], facts: KeyServiceFact[]): ServicePopup | undefined {
  if (!row.popup_enabled || !row.popup_description?.trim()) return undefined;
  return {
    title,
    description: row.popup_description.trim(),
    ...(photos[0] ? { image: photos[0] } : {}),
    images: photos,
    ...(row.card_status ? { status: row.card_status as ServiceStatus } : {}),
    facts,
    action: row.popup_action === "contact" ? "contact" : "none",
  };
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
    const photos = photosOf(row.id, title);
    const image = photos[0];
    const facts = factsOf(row);
    return [
      {
        id: row.id,
        title,
        description: row.detail_description,
        image,
        status: (row.card_status as ServiceStatus | null) ?? undefined,
        facts: facts.slice(0, SERVICE_PUBLIC_LIMITS.keyCardFacts),
      },
    ];
  });
  return cards.length >= SERVICE_PUBLIC_LIMITS.keyMin ? cards : [];
}

/**
 * Обычная услуга в списке «Ещё для вашего комфорта»: на странице — только заголовок (решение
 * владельца, шаг C5); с включёнными подробностями строка открывает окно (шаг C6)
 */
export interface OrdinaryServiceRow {
  id: string;
  title: string;
  /** Подробности; нет — строка статичная */
  popup?: ServicePopup;
}

export interface OrdinaryServiceCategory {
  key: ServiceCategoryKey;
  title: string;
  icon: ServiceCategoryIcon;
  items: OrdinaryServiceRow[];
}

/**
 * Список «Ещё для вашего комфорта» на странице «Услуги» — из единой модели услуг (шаг C5): обычные
 * услуги, показанные на сайте (public_visible = 1, representation = 'ordinary'), по категориям.
 * Категории — включённые владельцем, в его порядке и с его названиями (lib/db/serviceCategories.ts);
 * иконка — системная, у категории. Внутри категории — по category_sort_order. Заголовок строки —
 * display_name или название; статус, стоимость и факты строка не показывает — они есть только в
 * подробностях, если владелец их включил (popup, шаг C6). Категория
 * без показанных услуг не попадает; пустой список — блока нет. Прежний список из конфига
 * (servicesPage.catalog.categories) сайт не читает: он только источник переноса C2.
 */
export function getOrdinaryServiceCatalog(): OrdinaryServiceCategory[] {
  const rows = db
    .prepare(
      `SELECT id, name, price, unit, is_active, display_name, detail_description, card_status, category_key, ${POPUP_COLUMNS}
       FROM services WHERE public_visible = 1 AND representation = 'ordinary' AND category_key IS NOT NULL
       ORDER BY category_sort_order, id`
    )
    .all() as (Row & PopupRow & { category_key: string })[];
  return listServiceCategories()
    .filter((category) => category.enabled)
    .map((category) => ({
      key: category.key,
      title: category.name,
      icon: category.icon,
      items: rows
        .filter((row) => row.category_key === category.key)
        .map((row): OrdinaryServiceRow => {
          const title = row.display_name?.trim() ? row.display_name : row.name;
          // Фото и факты читаются только для строки с подробностями: статичной строке они не нужны
          const popup = row.popup_enabled ? popupOf(row, title, photosOf(row.id, title), factsOf(row)) : undefined;
          return { id: row.id, title, ...(popup ? { popup } : {}) };
        }),
    }))
    .filter((category) => category.items.length > 0);
}
