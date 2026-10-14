import { ROOM_AMENITY_GROUPS, amenityNameKey, type RoomAmenityGroupKey } from "@/lib/roomAmenityGroups";

/**
 * Показ справочника «Удобства номеров» (C9, частичный этап 14 октября): поиск, группа и «использование»
 * сочетаются через «и». Модуль без базы и без React — правила проверяет `npm run check:amenity-catalog`.
 *
 * - «Используется» — связь хотя бы с одной категорией, в том числе с черновиком и снятой с продажи;
 *   считаются категории, а не физические номера.
 * - Счётчики «Все / Используются / Не используются» считаются по поиску и выбранной группе, но до
 *   фильтра использования — иначе выбранный фильтр обнулил бы остальные.
 * - Порядок меняют только на полном списке группы: поиск и фильтр использования скрывают часть строк,
 *   выбор группы — нет.
 */

export type UsageFilter = "all" | "used" | "unused";
export type GroupFilter = "all" | RoomAmenityGroupKey;

export interface CatalogFilters {
  q: string;
  group: GroupFilter;
  usage: UsageFilter;
}

export const NO_FILTERS: CatalogFilters = { q: "", group: "all", usage: "all" };

interface Filterable {
  name: string;
  group: RoomAmenityGroupKey;
  categories: readonly unknown[];
}

export function hasActiveFilters(filters: CatalogFilters): boolean {
  return filters.q.trim() !== "" || filters.group !== "all" || filters.usage !== "all";
}

/** Скрывает ли фильтр часть строк внутри группы (порядок такого списка менять нельзя) */
export function hidesRowsInGroup(filters: CatalogFilters): boolean {
  return filters.q.trim() !== "" || filters.usage !== "all";
}

export function isUsed(item: Filterable): boolean {
  return item.categories.length > 0;
}

function matchesSearch(item: Filterable, q: string): boolean {
  const key = amenityNameKey(q);
  return key === "" || amenityNameKey(item.name).includes(key);
}

function matchesGroup(item: Filterable, group: GroupFilter): boolean {
  return group === "all" || item.group === group;
}

export function matchesFilters(item: Filterable, filters: CatalogFilters): boolean {
  if (!matchesSearch(item, filters.q) || !matchesGroup(item, filters.group)) return false;
  if (filters.usage === "used") return isUsed(item);
  if (filters.usage === "unused") return !isUsed(item);
  return true;
}

/** Счётчики быстрых фильтров: по поиску и группе, без учёта самого фильтра использования */
export function usageCounts(items: readonly Filterable[], filters: CatalogFilters): Record<UsageFilter, number> {
  const base = items.filter((item) => matchesSearch(item, filters.q) && matchesGroup(item, filters.group));
  const used = base.filter(isUsed).length;
  return { all: base.length, used, unused: base.length - used };
}

export interface GroupView<T> {
  key: RoomAmenityGroupKey;
  title: string;
  /** Все удобства группы в порядке справочника */
  all: T[];
  /** Найденные — в том же порядке */
  found: T[];
}

/**
 * Группы для показа в порядке справочника. Без условий видны все группы (пустая тоже — в неё можно
 * добавить); при поиске, фильтре использования или выбранной группе скрыты группы без результатов.
 */
export function groupViews<T extends Filterable>(items: readonly T[], filters: CatalogFilters): GroupView<T>[] {
  const views = ROOM_AMENITY_GROUPS.map(({ key, title }) => {
    const all = items.filter((item) => item.group === key);
    return { key, title, all, found: all.filter((item) => matchesFilters(item, filters)) };
  });
  if (!hasActiveFilters(filters)) return views;
  return views.filter((view) => view.found.length > 0);
}

/** Раскрыта ли группа: при условиях — все группы с результатами (с учётом ручных переключений поверх них), иначе прежнее ручное раскрытие */
export function isGroupOpen(
  key: RoomAmenityGroupKey,
  filters: CatalogFilters,
  manual: ReadonlySet<RoomAmenityGroupKey>,
  overrides: Readonly<Partial<Record<RoomAmenityGroupKey, boolean>>>
): boolean {
  return hasActiveFilters(filters) ? (overrides[key] ?? true) : manual.has(key);
}

/** Скрыла ли бы текущая выборка удобство с таким названием, группой и без категорий (новое удобство) */
export function hidesNewAmenity(filters: CatalogFilters, name: string, group: RoomAmenityGroupKey): boolean {
  return !matchesFilters({ name, group, categories: [] }, filters);
}

// ── Слова ─────────────────────────────────────────────────────────────────────────────────────

/** 1 категория, 2 категории, 5 категорий */
export function categoriesCount(n: number): string {
  const tail = n % 100;
  const last = n % 10;
  const word = tail >= 11 && tail <= 14 ? "категорий" : last === 1 ? "категория" : last >= 2 && last <= 4 ? "категории" : "категорий";
  return `${n} ${word}`;
}

/** «в 1 категории», «в 2 категориях» */
export function inCategories(n: number): string {
  const tail = n % 100;
  return `в ${n} ${tail >= 11 && tail <= 14 ? "категориях" : n % 10 === 1 ? "категории" : "категориях"}`;
}

/** 1 удобство, 2 удобства, 5 удобств */
export function amenitiesCount(n: number): string {
  const tail = n % 100;
  const last = n % 10;
  const word = tail >= 11 && tail <= 14 ? "удобств" : last === 1 ? "удобство" : last >= 2 && last <= 4 ? "удобства" : "удобств";
  return `${n} ${word}`;
}

/** Причина, по которой используемое удобство не удалить */
export function inUseReason(n: number): string {
  return `Удобство используется ${inCategories(n)}. Сначала уберите его из этих категорий.`;
}
