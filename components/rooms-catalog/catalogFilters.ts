import type { ResolvedRoom } from "@/types";
import type { AvailabilityState } from "@/components/booking/useRoomAvailability";
import { roomBlockReason } from "@/components/booking/roomReasons";

/**
 * Сложность управления каталогом зависит от того, сколько категорий у конкретного отеля,
 * а не от захардкоженного варианта вёрстки. Пороги — в одном месте:
 *
 *  < FILTERS_MIN_ROOMS       — ни фильтров, ни сортировки: даты и число гостей уже отсекают
 *                              достаточно, а три переключателя над тремя карточками только шумят
 *  ≥ FILTERS_MIN_ROOMS       — строка с вкладками типов, кнопкой «Фильтры» и сортировкой
 *  ≥ FILTERS_PANEL_MIN_ROOMS — фильтры уезжают в отдельную панель, чтобы не занимать строку целиком
 *
 * Значения подобраны на глаз под типичный ассортимент, менять их безопасно: вся вёрстка
 * управляется этими числами и составом данных, отдельных веток под «мало/много» нет.
 */
export const FILTERS_MIN_ROOMS = 5;
export const FILTERS_PANEL_MIN_ROOMS = 9;

export type CatalogSort = "recommended" | "price-asc";

export const SORT_OPTIONS: { value: CatalogSort; label: string }[] = [
  // «Рекомендуемые» — не скрытый алгоритм, а ручная настройка отеля через sortPriority.
  { value: "recommended", label: "Рекомендуемые" },
  { value: "price-asc", label: "Цена: сначала ниже" },
  // «Площадь: сначала больше» убрана (задача 11, карточка номера): площадь больше не системное
  // поле категории, а необязательная характеристика со свободным текстом — сортировать не по чему.
  // «Цена: сначала дороже» намеренно нет — выбирать он не помогает.
];

export interface CatalogFilters {
  /** null — «Все»; иначе значение Room.group */
  group: string | null;
  /** Значения из Room.keyFeatures; номер проходит, если содержит все выбранные */
  features: string[];
  /** Значения характеристики «Спальные места» */
  beds: string[];
}

export const EMPTY_FILTERS: CatalogFilters = { group: null, features: [], beds: [] };

export interface CatalogControls {
  /** Показывать ли строку управления вообще */
  enabled: boolean;
  /** Прятать ли фильтры в отдельную панель вместо строки */
  useFilterPanel: boolean;
  /** Вкладки типов размещения; пусто — вкладок нет */
  groups: string[];
  /** Особенности, которые реально различают номера */
  features: string[];
  /** Типы кроватей — только если выбор действительно есть */
  beds: string[];
  showSort: boolean;
}

/** Значения, которые есть у части номеров, но не у всех: то, что не различает — не фильтр. */
function distinguishingValues(rooms: ResolvedRoom[], valuesOf: (room: ResolvedRoom) => string[]): string[] {
  const counts = new Map<string, number>();
  for (const room of rooms) {
    for (const value of new Set(valuesOf(room))) {
      counts.set(value, (counts.get(value) ?? 0) + 1);
    }
  }
  return [...counts.entries()]
    .filter(([, count]) => count < rooms.length)
    .map(([value]) => value)
    .sort((a, b) => a.localeCompare(b, "ru"));
}

/**
 * Из состава номеров выводит, какие элементы управления вообще имеют смысл.
 * Пустой результат (нынешние три категории «Панорамы») — это штатный случай,
 * а не отключённая функция: страница показывает просто «Все номера».
 */
export function deriveCatalogControls(rooms: ResolvedRoom[]): CatalogControls {
  const enabled = rooms.length >= FILTERS_MIN_ROOMS;

  if (!enabled) {
    return {
      enabled: false,
      useFilterPanel: false,
      groups: [],
      features: [],
      beds: [],
      showSort: false,
    };
  }

  const groups = [...new Set(rooms.map((room) => room.group).filter((g): g is string => Boolean(g)))];

  return {
    enabled: true,
    useFilterPanel: rooms.length >= FILTERS_PANEL_MIN_ROOMS,
    // Одна группа ничего не разделяет — вкладки в этом случае не нужны.
    groups: groups.length >= 2 ? groups : [],
    features: distinguishingValues(rooms, (room) => room.keyFeatures),
    beds: distinguishingValues(rooms, (room) => bedsOf(room)),
    showSort: true,
  };
}

/**
 * Спальные места категории — характеристика первого уровня, если выбрана. Категория без неё в
 * фильтр «Кровать» не попадает (выбран фильтр — она не проходит)
 */
function bedsOf(room: ResolvedRoom): string[] {
  const beds = room.cardSpecs.find((spec) => spec.key === "beds");
  return beds ? [beds.value] : [];
}

export function hasActiveFilters(filters: CatalogFilters): boolean {
  return filters.group !== null || filters.features.length > 0 || filters.beds.length > 0;
}

export function applyFilters<T extends ResolvedRoom>(rooms: T[], filters: CatalogFilters): T[] {
  return rooms.filter((room) => {
    if (filters.group && room.group !== filters.group) return false;
    if (filters.beds.length > 0 && !bedsOf(room).some((bed) => filters.beds.includes(bed))) return false;
    return filters.features.every((feature) => room.keyFeatures.includes(feature));
  });
}

/**
 * Сортировка каталога. Занятые номера всегда уходят в конец, но НЕ исчезают: гость,
 * искавший конкретную категорию, должен видеть, что она существует, просто занята.
 */
export function sortRooms<T extends ResolvedRoom>(rooms: T[], sort: CatalogSort, unavailableIds: string[]): T[] {
  // Входной порядок — порядок категорий в базе (sort_order), раньше — порядок в конфиге
  const configOrder = new Map(rooms.map((room, index) => [room.id, index]));

  return [...rooms].sort((a, b) => {
    const busyA = unavailableIds.includes(a.id) ? 1 : 0;
    const busyB = unavailableIds.includes(b.id) ? 1 : 0;
    if (busyA !== busyB) return busyA - busyB;

    if (sort === "price-asc") return a.pricePerNight - b.pricePerNight;

    const priorityA = a.sortPriority ?? Number.MAX_SAFE_INTEGER;
    const priorityB = b.sortPriority ?? Number.MAX_SAFE_INTEGER;
    if (priorityA !== priorityB) return priorityA - priorityB;
    return (configOrder.get(a.id) ?? 0) - (configOrder.get(b.id) ?? 0);
  });
}

/**
 * Состояние карточки.
 *  idle      — дат ещё нет, о занятости честно ничего не известно
 *  checking  — проверка идёт
 *  unchecked — проверить не удалось; отель подтвердит даты при обработке заявки
 *  withdrawn — сняли с продажи, пока гость был на странице
 *  capacity  — не вмещает выбранное число гостей (без состава гостей не бывает)
 *  busy      — занят на выбранные даты
 *  available — свободен и подходит
 *
 * Причина — общее правило roomBlockReason (components/booking/roomReasons.ts): вместимость
 * раньше занятости, потому что гостям, которые не помещаются, другие даты не помогут.
 */
export type RoomCatalogStatus =
  | "idle"
  | "checking"
  | "unchecked"
  | "withdrawn"
  | "busy"
  | "capacity"
  | "available";

export function roomCatalogStatus(
  room: ResolvedRoom,
  { availability, hasDates, guests }: { availability: AvailabilityState; hasDates: boolean; guests: number | null }
): RoomCatalogStatus {
  const reason = roomBlockReason(room, { availability, guests });
  if (reason === "withdrawn" || reason === "capacity") return reason;

  if (!hasDates) return "idle";
  if (availability.status === "loading" || availability.status === "idle") return "checking";
  if (availability.status === "error") return "unchecked";
  return reason === "busy" ? "busy" : "available";
}

/** Номер можно взять в бронирование только из этих состояний. */
export function isSelectable(status: RoomCatalogStatus): boolean {
  return status === "available" || status === "unchecked";
}
