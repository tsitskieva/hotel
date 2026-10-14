import { SERVICE_REPRESENTATION_LABELS, type ServiceRepresentation } from "@/lib/serviceFields";
import type { ServiceOverview } from "@/lib/servicesAdminView";

/**
 * Экран «Все услуги»: условия фильтров, счётчики и состояния строки — чистые функции без разметки и
 * базы, чтобы список, счётчики быстрых фильтров и проверка (scripts/services-ux-check.ts) считали одним
 * и тем же кодом. Данные — ServiceOverview (lib/servicesAdminView.ts): «на сайте» — ответ публичных читателей.
 */

export type StatusFilter = "all" | "site" | "booking" | "hidden";
export type TypeFilter = "all" | ServiceRepresentation;

export interface ListFilters {
  q: string;
  status: StatusFilter;
  type: TypeFilter;
}

export const STATUS_FILTERS = ["all", "site", "booking", "hidden"] as const satisfies readonly StatusFilter[];
export const TYPE_FILTERS = ["all", "ordinary", "key", "expanded"] as const satisfies readonly TypeFilter[];

/** Условия состояния — единственное место: список и счётчики быстрых фильтров считают одним и тем же */
const STATUS_TEST: Record<StatusFilter, (service: ServiceOverview) => boolean> = {
  all: () => true,
  site: (service) => service.onSite,
  booking: (service) => service.isActive,
  hidden: (service) => !service.visible,
};

const lower = (text: string) => text.toLocaleLowerCase("ru-RU");

/** Поиск, состояние и тип сочетаются через «и». Поиск — по названию на сайте и по основному имени */
export function matchesFilters(service: ServiceOverview, filters: ListFilters): boolean {
  const needle = lower(filters.q.trim());
  return (
    STATUS_TEST[filters.status](service) &&
    (filters.type === "all" || service.representation === filters.type) &&
    (needle === "" || lower(service.title).includes(needle) || lower(service.name).includes(needle))
  );
}

/**
 * Счётчик каждого быстрого фильтра: сколько услуг он дал бы при том же поиске и типе, независимо от
 * выбранного сейчас состояния. Тот же `matchesFilters`, что у списка.
 */
export function statusCounts(services: ServiceOverview[], filters: ListFilters): Record<StatusFilter, number> {
  return Object.fromEntries(STATUS_FILTERS.map((status) => [status, services.filter((service) => matchesFilters(service, { ...filters, status })).length])) as Record<
    StatusFilter,
    number
  >;
}

/** Адрес списка с фильтрами: только отличающиеся от умолчания */
export function filtersQuery(filters: ListFilters): string {
  const params = new URLSearchParams();
  if (filters.q.trim()) params.set("q", filters.q);
  if (filters.status !== "all") params.set("status", filters.status);
  if (filters.type !== "all") params.set("type", filters.type);
  const text = params.toString();
  return text ? `?${text}` : "";
}

/** Фильтры из адреса: незнакомое значение — умолчание (тот же вид, что без фильтра) */
export function parseFilters(params: Record<string, string | string[] | undefined>): ListFilters {
  const one = (key: string) => (typeof params[key] === "string" ? (params[key] as string) : "");
  const status = one("status");
  const type = one("type");
  return {
    q: one("q").slice(0, 120),
    status: (STATUS_FILTERS as readonly string[]).includes(status) ? (status as StatusFilter) : "all",
    type: (TYPE_FILTERS as readonly string[]).includes(type) ? (type as TypeFilter) : "all",
  };
}

// ── Состояния строки: одно главное «На сайте» и причина отдельной строкой ────────────────────────

export interface ListBadge {
  /** Цельный текст: «Ключевая · На сайте», «Обычная · Нужно заполнить», «Скрыта» */
  text: string;
  /** ok — зелёный (на сайте), warn — янтарный (нужно заполнить), muted — серый (скрыта, категория скрыта) */
  tone: "ok" | "warn" | "muted";
}

/**
 * Единственный badge ячейки «Отображение на сайте» (только подача в админке, данные и readers не меняются):
 * - показ выключен → «Скрыта», без типа — даже если чего-то не хватает: пока показ выключен, готовность не
 *   вынесена в статус;
 * - показ включён и услугу фактически показывает публичный читатель → «<тип> · На сайте», зелёный;
 * - показ включён, не хватает обязательного → «<тип> · Нужно заполнить», янтарный; типа нет — просто
 *   «Нужно заполнить»;
 * - показ включён, данные готовы, мешает скрытая категория → «<тип> · Категория скрыта», серый: это
 *   решение владельца о категории, а не незаполненность;
 * - редкий остаток (всё есть, показ включён, сайт не показывает — например, в блоке «Ключевые услуги»
 *   одна услуга) → «<тип> · Не показывается», янтарный.
 * Фильтр «Скрытые» от этого не меняется: он по-прежнему про выключенный показ (`!visible`).
 */
export function listBadge(service: ServiceOverview): ListBadge {
  if (!service.visible) return { text: "Скрыта", tone: "muted" };
  if (service.representation === null) return { text: "Нужно заполнить", tone: "warn" };
  const type = SERVICE_REPRESENTATION_LABELS[service.representation];
  if (service.onSite) return { text: `${type} · На сайте`, tone: "ok" };
  if (service.problems.length > 0) return { text: `${type} · Нужно заполнить`, tone: "warn" };
  if (service.categoryHidden) return { text: `${type} · Категория скрыта`, tone: "muted" };
  return { text: `${type} · Не показывается`, tone: "warn" };
}

/** «Для показа не хватает категории» / «Для показа не хватает: фото первого экрана, …» */
export function missingText(problems: readonly string[]): string {
  // «нет категории» → «категории»: после «не хватает» нужен родительный падеж, остальные формулировки — через двоеточие
  if (problems.every((problem) => problem.startsWith("нет "))) return `Для показа не хватает ${problems.map((p) => p.slice(4)).join(", ")}`;
  return `Для показа не хватает: ${problems.join(", ")}`;
}

/**
 * Короткая причина под названием; null — сказать нечего. Только при включённом показе: у скрытой услуги
 * (в том числе неполной) под названием ничего нет.
 */
export function listReason(service: ServiceOverview): string | null {
  if (!service.visible || service.onSite) return null;
  if (service.representation === null) return "Для показа не хватает типа представления";
  if (service.problems.length > 0) return missingText(service.problems);
  if (service.categoryHidden) return "Показ включён, но категория скрыта";
  return service.notShownReason ? service.notShownReason[0]!.toLocaleUpperCase("ru-RU") + service.notShownReason.slice(1) : null;
}
