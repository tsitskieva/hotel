import { isServiceCategoryKey, type ServiceCategoryKey } from "@/lib/serviceCategories";

/**
 * Настройки формы заявки на сайте (раздел 11 задания): предел номеров, режим показа услуг, скрытые категории. Чистые
 * правила без базы: их читают запись, ручка и экран. Какие услуги предлагаются — по-прежнему `is_active`.
 */

export const BOOKING_ROOMS_LIMIT = { min: 1, max: 20 } as const;

export const BOOKING_FORM_MODES = ["categories", "list"] as const;
export type BookingFormMode = (typeof BOOKING_FORM_MODES)[number];

export const BOOKING_FORM_MODE_LABELS: Record<BookingFormMode, string> = {
  categories: "Категориями",
  list: "Списком",
};

/** По умолчанию — «Списком»: он не зависит от того, расставлены ли услугам категории */
export const DEFAULT_BOOKING_FORM_MODE: BookingFormMode = "list";

/** Где в форме показывается услуга, которой не выбрали категорию. В базу это не записывается */
export const FALLBACK_FORM_CATEGORY: ServiceCategoryKey = "extra";

export interface BookingFormSettings {
  maxRooms: number;
  mode: BookingFormMode;
  hiddenCategories: ServiceCategoryKey[];
}

/** Ключ предела номеров в `site_settings`: его читают и настройки формы, и подстановки документов */
export const BOOKING_MAX_ROOMS_KEY = "booking.max_rooms";

export function parseMaxRooms(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isInteger(value) && value >= BOOKING_ROOMS_LIMIT.min && value <= BOOKING_ROOMS_LIMIT.max ? value : fallback;
}

export function parseFormMode(value: unknown): BookingFormMode {
  return (BOOKING_FORM_MODES as readonly unknown[]).includes(value) ? (value as BookingFormMode) : DEFAULT_BOOKING_FORM_MODE;
}

/** Неизвестные ключи и повторы отбрасываются; не список — ничего не скрыто */
export function parseHiddenCategories(value: unknown): ServiceCategoryKey[] {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.filter((key): key is ServiceCategoryKey => typeof key === "string" && isServiceCategoryKey(key)))];
}

export function formCategoryOf(service: { category: ServiceCategoryKey | null }): ServiceCategoryKey {
  return service.category ?? FALLBACK_FORM_CATEGORY;
}

/** Скрытие категории действует в обоих режимах: смена режима не должна менять состав предложения */
export function visibleInBookingForm(service: { isActive: boolean; category: ServiceCategoryKey | null }, hidden: readonly ServiceCategoryKey[]): boolean {
  return service.isActive && !hidden.includes(formCategoryOf(service));
}
