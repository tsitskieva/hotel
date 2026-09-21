import { BOOKING_STATUSES, IN_PROGRESS_STATUSES } from "@/lib/bookingLifecycle";
import type { BookingFilters } from "@/lib/db/bookings";
import type { BookingStatus } from "@/types";

export const BOOKINGS_PAGE_SIZE = 50;

/** Значение фильтра статуса в URL: конкретный статус, «в работе» или пусто — все */
export const ACTIVE_STATUS_FILTER = "active";

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

export interface ParsedBookingQuery {
  filters: BookingFilters;
  page: number;
  /** Значения для полей фильтра — ровно то, что пришло в URL после очистки */
  values: { status: string; from: string; to: string; q: string };
}

/**
 * Разбор фильтров списка броней из URL — общий для страницы /admin/bookings и GET API.
 * Мусор в параметрах не ломает страницу, а просто игнорируется.
 */
export function parseBookingQuery(get: (key: string) => string | undefined): ParsedBookingQuery {
  const rawStatus = get("status") ?? "";
  const status =
    rawStatus === ACTIVE_STATUS_FILTER || (BOOKING_STATUSES as readonly string[]).includes(rawStatus)
      ? rawStatus
      : "";
  const from = ISO_DATE.test(get("from") ?? "") ? get("from")! : "";
  const to = ISO_DATE.test(get("to") ?? "") ? get("to")! : "";
  const q = (get("q") ?? "").trim().slice(0, 100);
  const pageNumber = Number.parseInt(get("page") ?? "1", 10);

  const statuses: readonly BookingStatus[] | undefined =
    status === ACTIVE_STATUS_FILTER
      ? IN_PROGRESS_STATUSES
      : status
        ? [status as BookingStatus]
        : undefined;

  return {
    filters: { statuses, from: from || undefined, to: to || undefined, query: q || undefined },
    page: Number.isFinite(pageNumber) && pageNumber > 0 ? pageNumber : 1,
    values: { status, from, to, q },
  };
}
