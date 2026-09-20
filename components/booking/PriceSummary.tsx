"use client";

import { useCatalog } from "@/components/catalog/CatalogProvider";
import { useBooking } from "@/components/booking/BookingProvider";
import { useBookingTotals } from "@/components/booking/useBookingTotals";
import {
  formatDateRange,
  formatPrice,
  guestsLabel,
  guestsWord,
  nightsWord,
} from "@/components/booking/formatting";
import type { PricingLine } from "@/lib/pricing";

export function PriceSummary() {
  const { services } = useCatalog();
  const { checkIn, checkOut, nights, guests, adults, children } = useBooking();
  const { room, lines, total } = useBookingTotals();

  function lineLabel(line: PricingLine): string {
    if (line.kind === "room") {
      return `${room?.name ?? "Номер"} × ${line.quantity} ${nightsWord(line.quantity)}`;
    }

    const service = services.find((s) => s.id === line.serviceId);
    if (!service) return "Услуга";

    switch (service.unit) {
      case "per_night":
        return `${service.name} × ${nights} ${nightsWord(nights)}`;
      case "per_person":
        return `${service.name} × ${guests} ${guestsWord(guests)}`;
      case "per_person_per_night":
        return `${service.name} × ${guests} ${guestsWord(guests)} × ${nights} ${nightsWord(nights)}`;
      default:
        return service.name;
    }
  }

  if (!room || nights <= 0) {
    return (
      <div className="border-t border-black/10 pt-4">
        <p className="text-sm opacity-60">Выберите даты и номер — покажем предварительную стоимость.</p>
      </div>
    );
  }

  return (
    <div className="border-t border-black/10 pt-3.5">
      <h3 className="font-sans! text-base font-semibold">
        Предварительная стоимость за {nights} {nightsWord(nights)}
      </h3>
      <p className="mt-0.5 text-xs opacity-60">
        {checkIn && checkOut ? `${formatDateRange(checkIn, checkOut)} · ` : ""}
        {guestsLabel(adults, children)}
      </p>

      <dl className="mt-3 space-y-1.5">
        {lines.map((line) => (
          <div
            key={line.serviceId ?? "room"}
            className="flex items-baseline justify-between gap-3 text-sm"
          >
            <dt className="opacity-70 min-w-0">{lineLabel(line)}</dt>
            <dd className="shrink-0 tabular-nums opacity-80">{formatPrice(line.amount)}</dd>
          </div>
        ))}
      </dl>

      <div className="mt-3 pt-3 border-t border-black/10 flex items-baseline justify-between gap-3">
        <span className="text-sm font-medium">Предварительная стоимость</span>
        <span className="text-2xl font-semibold tabular-nums">{formatPrice(total)}</span>
      </div>
      {/* Требование модели заявки: цена до ответа администратора не окончательная,
          и гость должен видеть это рядом с суммой, а не догадываться. */}
      <p className="mt-1.5 text-xs opacity-60">Окончательную сумму подтвердит администратор</p>
    </div>
  );
}
