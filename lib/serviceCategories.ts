import type { ServiceCategoryIcon } from "@/types";

/**
 * Системные категории обычных услуг на странице «Услуги» («Ещё для вашего комфорта»):
 * фиксированный справочник разработчика. Владелец включает и выключает категорию, меняет её
 * название на сайте и порядок (service_categories), но не заводит свои категории и не меняет
 * иконку. Ключ — стабильный: на него ссылается services.category_key.
 *
 * Строки service_categories нет — категория включена, название по умолчанию, порядок — как здесь.
 *
 * Модуль без БД: его будут читать сайт, запись, проверка ручки и редактор.
 */

export type ServiceCategoryKey = "hotel" | "trip" | "work" | "family" | "food" | "wellness" | "extra";

export interface ServiceCategoryType {
  key: ServiceCategoryKey;
  /** Название на сайте, пока владелец не задал своё */
  defaultName: string;
  /** Иконка категории (components/services/ServiceIcons.tsx) — не меняется владельцем */
  icon: ServiceCategoryIcon;
}

export const SERVICE_CATEGORY_TYPES: readonly ServiceCategoryType[] = [
  { key: "hotel", defaultName: "В отеле", icon: "hotel" },
  { key: "trip", defaultName: "Для поездки", icon: "trip" },
  { key: "work", defaultName: "Для работы", icon: "work" },
  { key: "family", defaultName: "Для семьи", icon: "family" },
  { key: "food", defaultName: "Питание", icon: "food" },
  { key: "wellness", defaultName: "Отдых и wellness", icon: "wellness" },
  { key: "extra", defaultName: "Дополнительные услуги", icon: "request" },
];

export const SERVICE_CATEGORY_KEYS = SERVICE_CATEGORY_TYPES.map((type) => type.key) as [ServiceCategoryKey, ...ServiceCategoryKey[]];

/** Длина названия категории, заданного владельцем */
export const SERVICE_CATEGORY_NAME_MAX = 60;

export function isServiceCategoryKey(value: string): value is ServiceCategoryKey {
  return (SERVICE_CATEGORY_KEYS as readonly string[]).includes(value);
}

export function serviceCategoryType(key: ServiceCategoryKey): ServiceCategoryType {
  return SERVICE_CATEGORY_TYPES.find((type) => type.key === key)!;
}
