/**
 * Типы переходного переноса содержимого в новую модель (задача 20, этап 4). Живут отдельно от
 * types/index.ts: модуль удаляется целиком, когда переключатся все части команды.
 */

/**
 * Части переноса (порядок, кто что пишет и какой этап удаляет часть — lib/contentBootstrap/sync.ts).
 * Здесь, а не в sync.ts, потому что на них ссылается и вывод модели: причина отказа относится
 * к конкретным частям и останавливает только прогон, в который они входят.
 */
export const PARTS = ["placements_home"] as const;

/**
 * Части, закрытые переходами при открытии базы, — команда их больше не пишет, вывод модели знает
 * их, чтобы отказ относился к нужным частям:
 * - этап 9: витрину услуг, возможности отеля и «Ключевые услуги» переносит
 *   lib/db/serviceShowcaseHandoff.ts их же выводом модели;
 * - C7 «Фото категорий номеров»: фото категорий (`room_photos`) переносит в связи категорий
 *   lib/db/roomPhotosHandoff.ts при открытии базы тем же выводом модели, дальше их ведёт админка;
 * - шаг C5 «Страницы услуг»: список «Ещё для вашего комфорта» (`placements_catalog`) переносит в
 *   единую модель lib/db/servicePublicHandoff.ts (шаг C2) — категории и места обычных услуг, —
 *   дальше его ведёт админка. Строк showcase_placements этого блока сайт не читает.
 */
export const HANDOFF_PARTS = ["room_photos", "service_showcase", "hotel_amenities", "placements_featured", "placements_catalog"] as const;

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
