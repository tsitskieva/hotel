"use client";

import { useCallback } from "react";
import { useRouter } from "next/navigation";
import { useBooking } from "@/components/booking/BookingProvider";
import { bookingEntryHref } from "@/lib/bookingDraft";

/**
 * Действие кнопки короткой формы дат: перейти в `/booking` с выбранными датами. Состава гостей
 * короткая форма не знает и в адрес его не пишет; `roomId` — категория, на странице которой стоит
 * форма (подсветка в `/booking`, счётчик там остаётся 0).
 */
export function useOpenBooking(roomId: string | null = null) {
  const router = useRouter();
  const { checkIn, checkOut } = useBooking();

  return useCallback(() => {
    router.push(bookingEntryHref({ checkIn, checkOut }, roomId));
  }, [router, checkIn, checkOut, roomId]);
}
