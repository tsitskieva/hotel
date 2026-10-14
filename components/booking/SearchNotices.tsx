"use client";

import type { ReactNode } from "react";
import { siteConfig } from "@/config/site.config";
import { Button } from "@/components/ui/Button";
import { formatDateRange, guestsGenitiveLabel } from "@/components/booking/formatting";
import { useHotelContact } from "@/components/booking/HotelContactText";

/**
 * Общие сообщения над списком категорий — одни на главной и в каталоге, чтобы одна и та же
 * ситуация называлась одинаково. Тексты — booking.unavailable.list в конфиге.
 */

/**
 * На выбранные даты не свободно ничего. Не пустая страница: ниже всё равно показываются все
 * категории в состоянии «занято» — иначе кажется, что таких номеров у отеля вообще нет.
 */
export function AllBusyNotice({
  checkIn,
  checkOut,
  onEditDates,
  children,
}: {
  checkIn: string | null;
  checkOut: string | null;
  onEditDates: () => void;
  /** Ближайшие даты, когда есть свободные номера (AnyNearestDates) */
  children?: ReactNode;
}) {
  const texts = siteConfig.booking.unavailable.list;
  const contact = useHotelContact();
  return (
    <div className="rounded-2xl border border-black/10 bg-accent-soft/40 px-5 py-5 md:px-7 md:py-6" role="status">
      <p className="font-sans! text-lg md:text-xl font-semibold leading-snug">
        {checkIn && checkOut ? texts.allBusyTitle({ datesLabel: formatDateRange(checkIn, checkOut) }) : texts.allBusyHeading}
      </p>
      <p className="mt-2 text-sm text-foreground/80 max-w-[560px]">{texts.allBusyText}</p>
      {children && <div className="mt-4">{children}</div>}
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <Button size="sm" onClick={onEditDates}>
          {siteConfig.booking.cta.changeDates}
        </Button>
        {contact && (
          <Button href={contact.href} size="sm" variant="outline">
            {texts.contactAction}
          </Button>
        )}
      </div>
    </div>
  );
}

/**
 * Номера, куда помещаются все гости, заняты, а свободные малы. Настоящая причина — сочетание
 * дат и числа гостей, поэтому и выхода два: другие даты или другое число гостей.
 */
export function NoneForGuestsNotice({
  checkIn,
  checkOut,
  guests,
  smallCapacity,
  onEditDates,
  onEditGuests,
  children,
}: {
  checkIn: string;
  checkOut: string;
  guests: number;
  /** Вместимость самой большой из свободных, но малых категорий */
  smallCapacity: number;
  onEditDates: () => void;
  onEditGuests: () => void;
  /** Ближайшие даты, когда свободна категория, вмещающая всех (AnyNearestDates) */
  children?: ReactNode;
}) {
  const texts = siteConfig.booking.unavailable.list;
  return (
    <div className="rounded-2xl border border-black/10 bg-accent-soft/40 px-5 py-5 md:px-7 md:py-6" role="status">
      <p className="text-sm text-foreground/80 max-w-[560px]">
        {texts.noneForGuestsText({
          guestsLabel: guestsGenitiveLabel(guests),
          datesLabel: formatDateRange(checkIn, checkOut),
          smallCapacityLabel: guestsGenitiveLabel(smallCapacity),
        })}
      </p>
      {children && <div className="mt-4">{children}</div>}
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <Button size="sm" onClick={onEditDates}>
          {siteConfig.booking.cta.changeDates}
        </Button>
        <Button size="sm" variant="outline" onClick={onEditGuests}>
          {siteConfig.booking.cta.changeGuests}
        </Button>
      </div>
    </div>
  );
}
