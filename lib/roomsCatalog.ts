import { ROOM_AMENITY_GROUPS, type RoomAmenityGroupKey } from "@/lib/roomAmenityGroups";
import { recommendedOrder } from "@/lib/roomOrder";
import type { ResolvedRoom } from "@/types";

/**
 * Фильтры и сортировка каталога `/rooms` — чистые правила без React, базы и сети. Страница держит
 * два состояния одного вида `CatalogFilters`: применённое (по нему строится список) и черновик
 * открытой панели; всё, что ниже, работает с любым из них.
 *
 * Фильтры — три раздела, между ними И:
 *  - «Категория» — группа каталога (`room.group`); внутри ИЛИ. Категория без группы проходит,
 *    только пока ничего не выбрано; варианта «Без группы» нет.
 *  - «Количество гостей» — вместимость одной категории: `capacity ≥ N`; `null` — «Любое», не
 *    ограничивает. Это не состав заявки: значение не превращается во взрослых и детей, не уходит в
 *    `/booking` и не участвует в статусах карточек и наличии.
 *  - «Удобства» — внутри И: у категории есть все выбранные.
 *
 * Сортировка — «Рекомендуемые» (канонический порядок `lib/roomOrder.ts`, второй версии нет),
 * «Сначала дешевле», «Сначала дороже»; равная цена — в порядке «Рекомендуемых». Когда наличие на
 * даты проверено, свободные идут раньше занятых, внутри каждой части — то же правило.
 *
 * Вход — категории каталога в порядке `lib/rooms.ts` (`sort_order`): на нём держатся порядок
 * вариантов фильтра и «Рекомендуемые». Входные массивы не меняются.
 */

/** Что правилам нужно знать о категории */
export type CatalogRoom = Pick<ResolvedRoom, "id" | "group" | "capacity" | "amenityCategories" | "pricePerNight" | "sortPriority">;

// ── Фильтры ─────────────────────────────────────────────────────────────────────────────────

export interface CatalogFilters {
  /** Выбранные группы каталога; пусто — раздел не ограничивает */
  groups: string[];
  /** Наименьшая вместимость одной категории; `null` — «Любое» */
  guests: number | null;
  /** Выбранные удобства (названия, как в каталоге удобств) */
  amenities: string[];
}

export const NO_CATALOG_FILTERS: CatalogFilters = { groups: [], guests: null, amenities: [] };

function amenitiesOf(room: CatalogRoom): string[] {
  return room.amenityCategories.flatMap((category) => category.items);
}

export function matchesCatalogFilters(room: CatalogRoom, filters: CatalogFilters): boolean {
  if (filters.groups.length > 0 && (room.group === undefined || !filters.groups.includes(room.group))) return false;
  if (filters.guests !== null && room.capacity < filters.guests) return false;
  if (filters.amenities.length > 0) {
    const own = new Set(amenitiesOf(room));
    if (!filters.amenities.every((amenity) => own.has(amenity))) return false;
  }
  return true;
}

/** Категории, которые останутся видны; порядок входа сохраняется. Длина — «Показать N вариантов» */
export function applyCatalogFilters<T extends CatalogRoom>(rooms: readonly T[], filters: CatalogFilters): T[] {
  return rooms.filter((room) => matchesCatalogFilters(room, filters));
}

/** «Фильтры · N»: сколько разделов ограничивают выдачу, а не сколько пунктов выбрано */
export function activeFilterSections(filters: CatalogFilters): number {
  return Number(filters.groups.length > 0) + Number(filters.guests !== null) + Number(filters.amenities.length > 0);
}

export function hasActiveCatalogFilters(filters: CatalogFilters): boolean {
  return activeFilterSections(filters) > 0;
}

// ── Варианты фильтров: что вообще может изменить выдачу ─────────────────────────────────────

export interface CatalogAmenityGroup {
  key: RoomAmenityGroupKey;
  title: string;
  items: string[];
}

export interface CatalogFilterOptions {
  /** Группы в порядке первого появления в каталоге; пусто — раздела «Категория» нет */
  groups: string[];
  /** Верхняя граница счётчика — наибольшая вместимость; `null` — раздела «Количество гостей» нет */
  guestsMax: number | null;
  /** Удобства, которые есть не у всех категорий, по группам удобств; пусто — раздела нет */
  amenities: CatalogAmenityGroup[];
  /** Есть хоть один раздел — кнопка «Фильтры» нужна */
  any: boolean;
}

/**
 * Разделы и их варианты — по каталогу целиком, а не по текущей выдаче: применённый фильтр списков
 * не перестраивает. Раздел есть, только если выбор в нём способен изменить выдачу:
 *  - «Категория» — групп две и больше, или группа одна, но есть категории без группы;
 *  - «Количество гостей» — вместимости категорий различаются;
 *  - «Удобства» — есть удобство, которое есть хотя бы у одной категории, но не у всех.
 * Удобства — под группами удобств в их постоянном порядке (`ROOM_AMENITY_GROUPS`, как на странице
 * номера), внутри группы — в порядке первого появления при обходе категорий каталога.
 */
export function deriveCatalogFilterOptions(rooms: readonly CatalogRoom[]): CatalogFilterOptions {
  const groups = [...new Set(rooms.flatMap((room) => (room.group === undefined ? [] : [room.group])))];
  const ungrouped = rooms.some((room) => room.group === undefined);
  const groupsUseful = groups.length >= 2 || (groups.length === 1 && ungrouped);

  const capacities = rooms.map((room) => room.capacity);
  const guestsMax = capacities.length > 0 && Math.max(...capacities) > Math.min(...capacities) ? Math.max(...capacities) : null;

  // Сколько категорий выбрали удобство и в какой группе удобств оно стоит — по первому появлению
  const usage = new Map<string, { key: string; count: number }>();
  for (const room of rooms) {
    for (const category of room.amenityCategories) {
      for (const item of new Set(category.items)) {
        const seen = usage.get(item);
        if (seen) seen.count += 1;
        else usage.set(item, { key: category.icon, count: 1 });
      }
    }
  }
  const amenities = ROOM_AMENITY_GROUPS.flatMap(({ key, title }) => {
    const items = [...usage.entries()]
      .filter(([, info]) => info.key === key && info.count < rooms.length)
      .map(([name]) => name);
    return items.length > 0 ? [{ key, title, items }] : [];
  });

  return {
    groups: groupsUseful ? groups : [],
    guestsMax,
    amenities,
    any: groupsUseful || guestsMax !== null || amenities.length > 0,
  };
}

// ── Изменение фильтров ──────────────────────────────────────────────────────────────────────

function toggle(list: readonly string[], value: string): string[] {
  return list.includes(value) ? list.filter((item) => item !== value) : [...list, value];
}

export function toggleCatalogGroup(filters: CatalogFilters, group: string): CatalogFilters {
  return { ...filters, groups: toggle(filters.groups, group) };
}

export function toggleCatalogAmenity(filters: CatalogFilters, amenity: string): CatalogFilters {
  return { ...filters, amenities: toggle(filters.amenities, amenity) };
}

/**
 * Счётчик «Количество гостей»: `Любое ↔ 1 … max`, шаг 1. «+» из «Любое» — 1, «−» из 1 — «Любое».
 * Выше `max` (наибольшей вместимости каталога) не поднимается, ниже «Любое» не опускается —
 * на границах значение не меняется (кнопка неактивна).
 */
export function stepCatalogGuests(value: number | null, direction: 1 | -1, max: number): number | null {
  if (direction === 1) {
    if (value === null) return max >= 1 ? 1 : null;
    return value < max ? value + 1 : value;
  }
  if (value === null || value <= 1) return null;
  return value - 1;
}

export function canIncreaseCatalogGuests(value: number | null, max: number): boolean {
  return value === null ? max >= 1 : value < max;
}

export function canDecreaseCatalogGuests(value: number | null): boolean {
  return value !== null;
}

/** Одно применённое значение — один chip: «Люксы ×», «4 гостя ×», «Балкон ×» */
export type CatalogFilterValue =
  | { kind: "group"; value: string }
  | { kind: "guests"; value: number }
  | { kind: "amenity"; value: string };

/** `selected` в порядке `order`; чего в `order` нет — в конце, как было (вариантов так не бывает) */
function inOrder(selected: readonly string[], order: readonly string[]): string[] {
  const rank = new Map(order.map((value, index) => [value, index]));
  return [...selected].sort((a, b) => (rank.get(a) ?? order.length) - (rank.get(b) ?? order.length));
}

/**
 * Значения для chips — в постоянном порядке, а не в порядке нажатий: разделы «Категория» →
 * «Количество гостей» → «Удобства», внутри раздела — как варианты стоят в самих фильтрах
 * (`options` — из `deriveCatalogFilterOptions` по всему каталогу).
 */
export function catalogFilterValues(filters: CatalogFilters, options: CatalogFilterOptions): CatalogFilterValue[] {
  const amenityOrder = options.amenities.flatMap((group) => group.items);
  return [
    ...inOrder(filters.groups, options.groups).map((value) => ({ kind: "group" as const, value })),
    ...(filters.guests !== null ? [{ kind: "guests" as const, value: filters.guests }] : []),
    ...inOrder(filters.amenities, amenityOrder).map((value) => ({ kind: "amenity" as const, value })),
  ];
}

/** Снять одно значение; остальные фильтры остаются как были */
export function removeCatalogFilterValue(filters: CatalogFilters, target: CatalogFilterValue): CatalogFilters {
  switch (target.kind) {
    case "group":
      return { ...filters, groups: filters.groups.filter((value) => value !== target.value) };
    case "guests":
      return { ...filters, guests: null };
    case "amenity":
      return { ...filters, amenities: filters.amenities.filter((value) => value !== target.value) };
  }
}

// ── Сортировка ──────────────────────────────────────────────────────────────────────────────

export type CatalogSort = "recommended" | "price-asc" | "price-desc";

export const DEFAULT_CATALOG_SORT: CatalogSort = "recommended";

export const CATALOG_SORTS: readonly CatalogSort[] = ["recommended", "price-asc", "price-desc"];

/** Что сортировке нужно знать о наличии; совместимо с `AvailabilityState` каталога */
export interface CatalogAvailability {
  status: "idle" | "loading" | "error" | "ready";
  unavailableRoomIds: readonly string[];
  withdrawnRoomIds: readonly string[];
}

/**
 * Какие категории уходят во вторую часть списка. `null` — делить не на что: дат нет, проверка
 * ещё идёт или не удалась. Недоступные — занятые на даты и снятые с продажи по ходу; вместимость
 * сюда не относится — не вместившая гостей фильтра категория просто не проходит фильтр.
 */
export function catalogUnavailableIds(hasDates: boolean, availability: CatalogAvailability): string[] | null {
  if (!hasDates || availability.status !== "ready") return null;
  return [...availability.unavailableRoomIds, ...availability.withdrawnRoomIds];
}

/**
 * Порядок выдачи. Основа — канонические «Рекомендуемые»; цена сортируется поверх них устойчиво,
 * поэтому при равной цене остаётся порядок «Рекомендуемых». `unavailableIds` (см.
 * `catalogUnavailableIds`) — свободные раньше недоступных, внутри каждой части то же правило;
 * `null` — без деления.
 */
export function sortCatalog<T extends CatalogRoom>(rooms: readonly T[], sort: CatalogSort, unavailableIds: readonly string[] | null): T[] {
  const recommended = recommendedOrder(rooms);
  const ordered =
    sort === "price-asc"
      ? recommended.sort((a, b) => a.pricePerNight - b.pricePerNight)
      : sort === "price-desc"
        ? recommended.sort((a, b) => b.pricePerNight - a.pricePerNight)
        : recommended;

  if (unavailableIds === null) return ordered;
  const unavailable = new Set(unavailableIds);
  return [...ordered.filter((room) => !unavailable.has(room.id)), ...ordered.filter((room) => unavailable.has(room.id))];
}
