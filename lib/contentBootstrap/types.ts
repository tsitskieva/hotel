/**
 * Типы переходного переноса содержимого в новую модель (задача 20, этап 4). Живут отдельно от
 * types/index.ts: модуль удаляется целиком, когда переключатся все части команды.
 */

/**
 * Части переноса (порядок, кто что пишет и какой этап удаляет часть — lib/contentBootstrap/sync.ts).
 * Здесь, а не в sync.ts, потому что на них ссылается и вывод модели: причина отказа относится
 * к конкретным частям и останавливает только прогон, в который они входят.
 */
export const PARTS = ["room_photos", "placements_catalog", "placements_home"] as const;

/**
 * Части, закрытые этапом 9: витрину услуг, возможности отеля и «Ключевые услуги» переносит
 * открытие базы (lib/db/serviceShowcaseHandoff.ts) их же выводом модели — команда их больше
 * не пишет. Вывод модели знает их, чтобы отказ относился к нужным частям.
 */
export const HANDOFF_PARTS = ["service_showcase", "hotel_amenities", "placements_featured"] as const;

/** Часть команды */
export type Part = (typeof PARTS)[number];
/** Часть вывода модели: команды или перехода этапа 9 */
export type ModelPart = Part | (typeof HANDOFF_PARTS)[number];

/** Блоки витрины — значения showcase_placements.block */
export type ShowcaseBlock = "services_featured" | "services_catalog" | "home_care";

/** Поля сущности, в которых может жить смысл несохранённой строки */
export type CoverField = "name" | "description" | "detail_description" | "schedule" | "details" | "note";

/**
 * Что сделать со строкой, которая после переноса не совпадает с названием сущности:
 * положить дословно (`store`) или сослаться на поля, где её смысл уже есть (`covered`).
 */
export type TextFate =
  | { store: "description" | "details"; note?: string }
  | { covered: CoverField[]; note: string };

/** Пункт списка или «Сервиса и заботы», который на самом деле услуга */
export interface ServiceLink {
  block: Exclude<ShowcaseBlock, "services_featured">;
  /** Группа списка; у «Сервиса и заботы» нет */
  group?: string;
  /** Точный текст пункта (у «Сервиса и заботы» — заголовок) */
  text: string;
  serviceId: string;
  /** Судьба самого текста пункта. Не нужна, если он совпадает с названием на витрине или в БД */
  title?: TextFate;
  /** Судьба короткого текста пункта «Сервиса и заботы» */
  description?: TextFate;
}

export type MergeVariant = { text: string } & TextFate;

/** Разные формулировки одной возможности отеля и её название */
export interface HotelAmenityMerge {
  name: string;
  variants: MergeVariant[];
}

export interface ContentDecisions {
  serviceLinks: ServiceLink[];
  hotelAmenityMerges: HotelAmenityMerge[];
}
