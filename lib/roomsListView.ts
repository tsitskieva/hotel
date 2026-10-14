import { HOME_ROOMS_LIMIT, recommendedOrder } from "@/lib/roomOrder";
import type { Room } from "@/types";

/**
 * Каталог «Номера → Категории»: состояние категории, условия фильтров, счётчики и пометка «На главной» —
 * чистые функции без разметки и базы, чтобы список, счётчики и проверка (scripts/room-editor-check.ts)
 * считали одним и тем же кодом. Фильтры живут в адресе (`?q=&status=`), как у «Всех услуг».
 */

/** Состояние категории для владельца: черновик, в продаже, снята с продажи */
export type CategoryState = "draft" | "on_sale" | "off_sale";

export function categoryState(category: { status: "draft" | "published"; isActive: boolean }): CategoryState {
  if (category.status === "draft") return "draft";
  return category.isActive ? "on_sale" : "off_sale";
}

/** Что каталог знает о категории */
export interface CategoryListItem {
  id: string;
  name: string | null;
  status: "draft" | "published";
  isActive: boolean;
  pricePerNight: number | null;
  capacity: number | null;
  unitsCount: number | null;
  /** Первое фото (главное); нет фото — null, строка без изображения */
  cover: string | null;
}

export type StatusFilter = "all" | CategoryState;

export interface ListFilters {
  q: string;
  status: StatusFilter;
}

export const STATUS_FILTERS = ["all", "on_sale", "off_sale", "draft"] as const satisfies readonly StatusFilter[];

const lower = (text: string) => text.toLocaleLowerCase("ru-RU");

function matchesStatus(item: CategoryListItem, status: StatusFilter): boolean {
  return status === "all" || categoryState(item) === status;
}

/** Поиск по названию и состояние сочетаются через «и» */
export function matchesFilters(item: CategoryListItem, filters: ListFilters): boolean {
  const needle = lower(filters.q.trim());
  return matchesStatus(item, filters.status) && (needle === "" || lower(item.name ?? "Без названия").includes(needle));
}

/** Счётчик каждого фильтра состояния при том же поиске, независимо от выбранного состояния */
export function statusCounts(items: CategoryListItem[], filters: ListFilters): Record<StatusFilter, number> {
  return Object.fromEntries(
    STATUS_FILTERS.map((status) => [status, items.filter((item) => matchesFilters(item, { ...filters, status })).length])
  ) as Record<StatusFilter, number>;
}

/** Адрес списка с фильтрами: только отличающиеся от умолчания */
export function filtersQuery(filters: ListFilters): string {
  const params = new URLSearchParams();
  if (filters.q.trim()) params.set("q", filters.q);
  if (filters.status !== "all") params.set("status", filters.status);
  const text = params.toString();
  return text ? `?${text}` : "";
}

/** Фильтры из адреса: незнакомое значение — умолчание */
export function parseFilters(params: Record<string, string | string[] | undefined>): ListFilters {
  const one = (key: string) => (typeof params[key] === "string" ? (params[key] as string) : "");
  const status = one("status");
  return {
    q: one("q").slice(0, 120),
    status: (STATUS_FILTERS as readonly string[]).includes(status) ? (status as StatusFilter) : "all",
  };
}

/**
 * Категории, которые главная показывает «Рекомендуемыми»: тот же вход и тот же порядок, что у читателя
 * (components/landing/Rooms.tsx = `recommendedOrder(getActiveRooms()).slice(0, HOME_ROOMS_LIMIT)`).
 * Вход — только категории в продаже; черновик и снятая с продажи не попадают.
 */
export function homeRoomIds(activeRooms: readonly Pick<Room, "id" | "sortPriority">[]): string[] {
  return recommendedOrder(activeRooms)
    .slice(0, HOME_ROOMS_LIMIT)
    .map((room) => room.id);
}
