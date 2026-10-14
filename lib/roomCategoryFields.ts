/**
 * Поля категории номера в админке (задача 20, этап 6): названия для владельца, что обязательно
 * для публикации и что рекомендуется заполнить. Модуль без зависимостей от БД — им пользуются и
 * сервер (lib/db/rooms.ts, lib/validation.ts), и редактор в браузере.
 */

import { SERVICE_MEDIA_ALT_MAX } from "@/lib/serviceMedia";

/**
 * Поля категории, которые правит редактор. Старых колонок площади, кровати / планировки с подписью
 * и «особенности» (area, layout_*, signature_*) здесь нет: с задачи 11 их заменили характеристики
 * первого уровня (lib/roomCardSpecs.ts). Колонки остаются в базе ради отката, но админка их не
 * показывает и не пишет, а сайт не читает.
 */
export interface RoomCategoryFields {
  name: string | null;
  slug: string | null;
  /** Группа для вкладок каталога («Номера», «Люксы») */
  catalogGroup: string | null;
  pricePerNight: number | null;
  capacity: number | null;
  unitsCount: number | null;
  description: string | null;
  tagline: string | null;
  contextLabel: string | null;
  highlight: string | null;
  keyFeatures: string[];
  storyHeading: string | null;
  longDescription: string | null;
  additionalNote: string | null;
}

export type RoomCategoryFieldKey = keyof RoomCategoryFields;

/**
 * Без них сайт и бронирование не могут показать и продать категорию (этап 2 задачи 20). Фото
 * сюда не входят: нет фото — на сайте заглушка (рекомендация «Фото» публикацию не блокирует). Площадь и кровать /
 * планировка обязательными больше не являются (задача 11): показывать их или нет, решают характеристики карточки.
 */
export const PUBLISH_REQUIRED_FIELDS = [
  "name",
  "slug",
  "pricePerNight",
  "capacity",
  "unitsCount",
] as const satisfies readonly RoomCategoryFieldKey[];

/** Публикацию не блокируют, но без них страница номера выглядит пустой */
export const PUBLISH_RECOMMENDED_FIELDS = [
  "description",
  "tagline",
  "storyHeading",
  "longDescription",
] as const satisfies readonly RoomCategoryFieldKey[];

/** Подписи полей — те же, что в редакторе и в объяснениях отказа публикации */
export const ROOM_FIELD_LABELS: Record<RoomCategoryFieldKey, string> = {
  name: "Название",
  slug: "Адрес страницы",
  catalogGroup: "Группа в каталоге",
  pricePerNight: "Цена за ночь",
  capacity: "Вместимость",
  unitsCount: "Номеров в категории",
  description: "Короткое описание",
  tagline: "Подзаголовок страницы номера",
  contextLabel: "Капсула над названием",
  highlight: "Подпись в списке номеров при бронировании",
  keyFeatures: "Отличия от других номеров",
  storyHeading: "Заголовок рассказа о номере",
  longDescription: "Рассказ о номере",
  additionalNote: "Дополнение к рассказу",
};

/** Сколько фото может быть у одной категории (C7) и длина подписи фото — как у услуг */
export const ROOM_MEDIA_MAX = 10;
export const ROOM_MEDIA_ALT_MAX = SERVICE_MEDIA_ALT_MAX;

/** Пределы чисел и списков — общие для проверки на сервере и подсказок в форме */
export const ROOM_LIMITS = {
  price: 10_000_000,
  /** Как предел гостей в заявке (lib/validation.ts) */
  capacity: 50,
  units: 999,
  keyFeatures: 4,
} as const;

/** Каких обязательных для публикации полей не хватает */
export function missingForPublish(fields: RoomCategoryFields): RoomCategoryFieldKey[] {
  return PUBLISH_REQUIRED_FIELDS.filter((key) => fields[key] === null);
}

// ── «Главное в номере» (задача 20, этап 8) ──────────────────────────────────────────────────

/**
 * Необязательный блок категории. Три состояния независимы: сохранённые тексты, показ на сайте
 * (`enabled`) и фото. Показ требует заголовок и текст; надзаголовок и фото — нет. Неполный блок
 * хранится, пока показ выключен. Фото до этапа 11 только просматривается (меняет его перенос
 * из конфига, а потом — управление фото).
 */
export interface RoomFeatureFields {
  enabled: boolean;
  eyebrow: string | null;
  heading: string | null;
  text: string | null;
}

/** Блок в редакторе: тексты, показ и путь фото (только для просмотра) */
export interface RoomFeatureAdmin extends RoomFeatureFields {
  image: string | null;
}

export const ROOM_FEATURE_LIMITS = { eyebrow: 40, heading: 120, text: 600 } as const;

/** Надзаголовок, который подставляется при первом заполнении блока; владелец может стереть */
export const ROOM_FEATURE_DEFAULT_EYEBROW = "Главное в номере";

export const ROOM_FEATURE_LABELS = {
  eyebrow: "Надзаголовок",
  heading: "Заголовок",
  text: "Текст",
} as const;

/** Каких полей не хватает, чтобы показывать блок */
export function missingForFeature(feature: Pick<RoomFeatureFields, "heading" | "text">): ("heading" | "text")[] {
  return (["heading", "text"] as const).filter((key) => feature[key] === null);
}
