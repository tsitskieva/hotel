"use client";

import { useBooking } from "@/components/booking/BookingProvider";
import { withStay } from "@/components/booking/stayParams";
import { Breadcrumbs } from "@/components/layout/Breadcrumbs";

/* "Главная" и "Номера" несут текущие даты (и гостей, если они выбраны) в query — если гость уже выбрал их на странице
   номера, возврат в каталог не должен требовать вводить их заново (см. stayParams.ts). Разделитель — слэш, как у плашек
   вторичных страниц; крошки стоят на светлой плашке вводного блока (RoomIntro), поэтому тон обычный, не «на фото». */
export function RoomBreadcrumb({ roomName }: { roomName: string }) {
  const { checkIn, checkOut, party } = useBooking();
  const stay = { checkIn, checkOut, party };

  return (
    <Breadcrumbs
      separator="slash"
      items={[
        { label: "Главная", href: withStay("/", stay) },
        { label: "Номера", href: withStay("/rooms", stay) },
        { label: roomName },
      ]}
    />
  );
}
