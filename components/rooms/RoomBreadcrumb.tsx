"use client";

import { useBooking } from "@/components/booking/BookingProvider";
import { withStay } from "@/components/booking/stayParams";
import { Breadcrumbs } from "@/components/layout/Breadcrumbs";

/* "Главная" и "Номера" несут текущие даты (и гостей, если они выбраны) в query — если гость уже выбрал их на странице
   номера, возврат в каталог не должен требовать вводить их заново (см. stayParams.ts). */
export function RoomBreadcrumb({ roomName }: { roomName: string }) {
  const { checkIn, checkOut, party } = useBooking();
  const stay = { checkIn, checkOut, party };

  return (
    <Breadcrumbs
      items={[
        { label: "Главная", href: withStay("/", stay) },
        { label: "Номера", href: withStay("/rooms", stay) },
        { label: roomName },
      ]}
    />
  );
}
