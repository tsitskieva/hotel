/**
 * Типы вывода модели для переходов содержимого в новую модель (задача 20, этап 4). Живут отдельно от
 * types/index.ts: модуль удаляется целиком на этапе 12.
 */

/**
 * Части вывода модели. Команда `content:bootstrap` и её проверка удалены: последнюю часть
 * (`placements_home`, «Сервис и забота» на главной) закрыл переход lib/db/homeCareHandoff.ts, и
 * команде писать стало нечего. Все части теперь закрыты переходами при открытии базы, вывод модели
 * знает их, чтобы отказ относился к нужным частям:
 * - этап 9: витрину услуг, возможности отеля и «Ключевые услуги» переносит
 *   lib/db/serviceShowcaseHandoff.ts их же выводом модели;
 * - C7 «Фото категорий номеров»: фото категорий (`room_photos`) переносит в связи категорий
 *   lib/db/roomPhotosHandoff.ts при открытии базы тем же выводом модели, дальше их ведёт админка;
 * - шаг C5 «Страницы услуг»: список «Ещё для вашего комфорта» (`placements_catalog`) переносит в
 *   единую модель lib/db/servicePublicHandoff.ts (шаг C2) — категории и места обычных услуг, —
 *   дальше его ведёт админка. Строк showcase_placements этого блока сайт не читает;
 * - «Сервис и забота» на главной (`placements_home`): блок и его размещения переносит из конфига
 *   lib/db/homeCareHandoff.ts (свой вывод пунктов), дальше их ведёт админка «Услуги → На главной».
 */
export const HANDOFF_PARTS = [
  "room_photos",
  "service_showcase",
  "hotel_amenities",
  "placements_featured",
  "placements_catalog",
  "placements_home",
] as const;

/** Часть вывода модели */
export type ModelPart = (typeof HANDOFF_PARTS)[number];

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
