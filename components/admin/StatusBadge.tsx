import { STATUS_LABELS } from "@/lib/bookingLifecycle";
import type { BookingStatus } from "@/types";

/** Цвета статусов — общие для бейджа и полос шахматки, чтобы статус узнавался одинаково */
export const STATUS_STYLES: Record<BookingStatus, string> = {
  pending: "bg-amber-100 text-amber-800",
  confirmed: "bg-green-100 text-green-800",
  checked_in: "bg-accent-soft text-accent",
  checked_out: "bg-black/5 text-black/60",
  cancelled: "bg-red-100 text-red-800",
  // Отказ отеля — обычный исход разбора заявки, а не тревога: нейтральный тон, но не серый
  // «Гость выехал» и не красная «Отменена»
  declined: "bg-slate-100 text-slate-700",
  no_show: "bg-orange-100 text-orange-800",
};

export function StatusBadge({ status }: { status: BookingStatus }) {
  return (
    <span className={`inline-block whitespace-nowrap rounded-full px-3 py-1 text-xs font-medium ${STATUS_STYLES[status]}`}>
      {STATUS_LABELS[status]}
    </span>
  );
}
