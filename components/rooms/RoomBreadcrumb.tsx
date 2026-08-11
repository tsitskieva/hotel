"use client";

import Link from "next/link";
import { useBooking } from "@/components/booking/BookingProvider";

/* "Главная" несёт текущие даты/гости в query — если гость уже выбрал их на странице номера,
   переход на главную не должен их терять. Отдельной страницы /rooms нет — "Номера" всегда
   ведёт на /#rooms (см. Rooms.tsx, RoomOptionList.tsx, footer-конфиг). */
export function RoomBreadcrumb({ roomName }: { roomName: string }) {
  const { checkIn, checkOut, adults, children } = useBooking();

  let homeHref = "/";
  if (checkIn && checkOut) {
    const params = new URLSearchParams();
    params.set("checkIn", checkIn);
    params.set("checkOut", checkOut);
    params.set("adults", String(adults));
    params.set("children", String(children));
    homeHref = `/?${params.toString()}`;
  }

  return (
    <nav aria-label="Хлебные крошки" className="flex items-center gap-2 text-sm text-foreground/60">
      <Link href={homeHref} className="hover:text-accent transition">
        Главная
      </Link>
      <span aria-hidden>→</span>
      <Link href="/#rooms" className="hover:text-accent transition">
        Номера
      </Link>
      <span aria-hidden>→</span>
      <span aria-current="page" className="text-foreground">
        {roomName}
      </span>
    </nav>
  );
}
