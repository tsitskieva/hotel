"use client";

import { useMemo } from "react";
import { siteConfig } from "@/config/site.config";
import { useBooking } from "@/components/booking/BookingProvider";
import { calculateBreakdown } from "@/lib/pricing";

/**
 * Расчёт брони в одном месте: итоговая зона, шаг контактов и экран успеха
 * показывают одни и те же числа, посчитанные общей с сервером логикой.
 */
export function useBookingTotals() {
  const { nights, guests, selectedRoomId, upsellIds } = useBooking();

  const room = siteConfig.rooms.find((r) => r.id === selectedRoomId) ?? null;

  const services = useMemo(
    () => siteConfig.services.filter((service) => upsellIds.includes(service.id)),
    [upsellIds]
  );

  const lines = useMemo(() => {
    if (!room || nights <= 0) return [];
    return calculateBreakdown({
      pricePerNight: room.pricePerNight,
      nights,
      guests,
      services,
    });
  }, [room, nights, guests, services]);

  const total = useMemo(() => lines.reduce((sum, line) => sum + line.amount, 0), [lines]);

  return { room, services, lines, total };
}
