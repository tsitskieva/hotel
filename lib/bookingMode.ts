import { siteConfig } from "@/config/site.config";

export type BookingMode = "instant" | "pending";

/**
 * Dev/ops-переключатель поведения бронирования — намеренно в .env, а не в
 * site.config.ts, чтобы не смешивать его с файлом контента для реskin перед встречей.
 */
export function getBookingMode(): BookingMode {
  return process.env.BOOKING_MODE === "instant" ? "instant" : "pending";
}

export function getPendingHours(): number {
  return siteConfig.booking.pendingHours;
}
