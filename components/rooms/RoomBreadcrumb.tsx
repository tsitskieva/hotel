"use client";

import Link from "next/link";
import { useBooking } from "@/components/booking/BookingProvider";
import { withStay } from "@/components/booking/stayParams";

/* "Главная" и "Номера" несут текущие даты/гостей в query — если гость уже выбрал их на странице
   номера, возврат в каталог не должен требовать вводить их заново (см. stayParams.ts). */
export function RoomBreadcrumb({ roomName }: { roomName: string }) {
  const { checkIn, checkOut, adults, children } = useBooking();
  const stay = { checkIn, checkOut, adults, children };

  return (
    <nav aria-label="Хлебные крошки" className="flex items-center gap-2 text-sm text-foreground/60">
      <Link href={withStay("/", stay)} className="hover:text-accent transition">
        Главная
      </Link>
      <span aria-hidden>→</span>
      <Link href={withStay("/rooms", stay)} className="hover:text-accent transition">
        Номера
      </Link>
      <span aria-hidden>→</span>
      <span aria-current="page" className="text-foreground">
        {roomName}
      </span>
    </nav>
  );
}
