/**
 * Поля категории номера в админке (задача 20, этап 6): названия для владельца, что обязательно
 * для публикации и что рекомендуется заполнить. Модуль без зависимостей от БД — им пользуются и
 * сервер (lib/db/rooms.ts, lib/validation.ts), и редактор в браузере.
 */

export interface RoomCategoryFields {
  name: string | null;
  slug: string | null;
  /** Группа для вкладок каталога («Номера», «Люксы») */
  catalogGroup: string | null;
  pricePerNight: number | null;
  capacity: number | null;
  unitsCount: number | null;
  area: number | null;
  /** «Кровать» или «Планировка» — подпись к layoutDetail */
  layoutLabel: string | null;
  layoutDetail: string | null;
  description: string | null;
  tagline: string | null;
  contextLabel: string | null;
  highlight: string | null;
  signatureValue: string | null;
  signatureLabel: string | null;
  keyFeatures: string[];
  storyHeading: string | null;
  longDescription: string | null;
  additionalNote: string | null;
}

export type RoomCategoryFieldKey = keyof RoomCategoryFields;

/**
 * Без них сайт и бронирование не могут показать и продать категорию (этап 2 задачи 20). Фото
 * сюда не входят: до этапа 11 вместо них заглушка.
 */
export const PUBLISH_REQUIRED_FIELDS = [
  "name",
  "slug",
  "pricePerNight",
  "capacity",
  "unitsCount",
  "area",
  "layoutDetail",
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
  unitsCount: "Количество номеров",
  area: "Площадь",
  layoutLabel: "Подпись: кровать или планировка",
  layoutDetail: "Кровать или планировка",
  description: "Короткое описание",
  tagline: "Подзаголовок страницы номера",
  contextLabel: "Для какой поездки",
  highlight: "Главное преимущество",
  signatureValue: "Особенность",
  signatureLabel: "Пояснение к особенности",
  keyFeatures: "Отличия от других номеров",
  storyHeading: "Заголовок рассказа о номере",
  longDescription: "Рассказ о номере",
  additionalNote: "Дополнение к рассказу",
};

/** Подписи к «Кровать / планировка», которые встречаются на сайте; можно ввести свою */
export const LAYOUT_LABEL_OPTIONS = ["Кровать", "Планировка"] as const;

/** Пределы чисел и списков — общие для проверки на сервере и подсказок в форме */
export const ROOM_LIMITS = {
  price: 10_000_000,
  /** Как предел гостей в заявке (lib/validation.ts) */
  capacity: 50,
  units: 999,
  area: 10_000,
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
