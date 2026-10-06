"use client";

import type { ReactNode } from "react";
import { siteConfig } from "@/config/site.config";
import { Button } from "@/components/ui/Button";
import { useBooking } from "@/components/booking/BookingProvider";
import { roomCardSpecIcons } from "@/components/room-card/RoomCardIcons";
import type { ResolvedRoom } from "@/types";

function SpecItem({ icon, value, label }: { icon: ReactNode; value: string; label: string }) {
  return (
    <div className="flex items-center gap-2">
      <span className="text-accent shrink-0">{icon}</span>
      <span>
        <span className="block text-sm font-medium">{value}</span>
        <span className="block text-xs opacity-60">{label}</span>
      </span>
    </div>
  );
}

/**
 * Шапка страницы номера. Характеристики — те же, что на карточке категории (характеристики первого
 * уровня, выбор и порядок владельца); ни одной не выбрано — строки нет. Старые поля категории
 * (площадь, кровать / планировка, «особенность») сюда больше не читаются.
 */
export function RoomIntro({ room }: { room: ResolvedRoom }) {
  const { requestDateFocus } = useBooking();
  const iconClassName = "w-[18px] h-[18px]";

  return (
    <div className="flex flex-col lg:flex-row lg:items-end lg:justify-between gap-6 mb-8 md:mb-10">
      <div>
        <h1 className="text-3xl md:text-4xl font-semibold mb-2">{room.name}</h1>
        {room.tagline && <p className="text-base md:text-lg opacity-70 max-w-xl">{room.tagline}</p>}

        {room.cardSpecs.length > 0 && (
          <div className="mt-5 flex flex-wrap gap-x-8 gap-y-3">
            {room.cardSpecs.map((spec) => {
              const Icon = roomCardSpecIcons[spec.key];
              return <SpecItem key={spec.key} icon={<Icon aria-hidden className={iconClassName} />} value={spec.value} label={spec.label} />;
            })}
          </div>
        )}
      </div>

      {/* Цена набрана крупно и не переносится по словам, кнопка тоже не ужимается — на узких
          экранах пара не помещалась в строку и страница ехала вбок. flex-wrap уводит кнопку
          под цену вместо того, чтобы выталкивать её за край. */}
      <div className="flex flex-wrap items-center gap-x-5 gap-y-3 shrink-0">
        <p className="text-2xl font-semibold whitespace-nowrap">
          от {room.pricePerNight.toLocaleString("ru-RU")} ₽
          <span className="text-base font-normal opacity-60"> /ночь</span>
        </p>
        <Button onClick={() => requestDateFocus("section")} className="shrink-0">
          {siteConfig.booking.cta.checkDates}
        </Button>
      </div>
    </div>
  );
}
