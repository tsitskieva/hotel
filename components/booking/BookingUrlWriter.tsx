"use client";

import { useEffect } from "react";
import { useBooking } from "@/components/booking/BookingProvider";
import { stayQuery } from "@/components/booking/stayParams";

/**
 * Держит выбранные даты и гостей в адресе страницы: /rooms?checkIn=…&checkOut=…&adults=…&children=…
 *
 * Тот же приём, что shareDatesInUrl в Hero.tsx (URLSearchParams + history.replaceState —
 * состояние уже в контексте, перерисовывать страницу ради адресной строки незачем). Здесь это
 * постоянный эффект, а не действие по кнопке: даты меняются и без нажатия «Проверить».
 *
 * Зачем: ссылка на страницу номера и возврат назад не теряют дат, а HeaderLogoLink читает
 * их прямо из window.location.search в момент клика (useBooking() шапке недоступен).
 *
 * Пока полной пары дат нет, параметров в адресе нет вовсе: одно число гостей поиска не
 * описывает, а «/rooms?adults=1&children=0» у гостя, который ещё ничего не выбрал, выглядит
 * мусором в адресной строке и попадает в закладки.
 */
export function BookingUrlWriter() {
  const { checkIn, checkOut, adults, children } = useBooking();

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const stay = stayQuery({ checkIn, checkOut, adults, children });

    if (stay) {
      for (const [key, value] of new URLSearchParams(stay)) params.set(key, value);
    } else {
      for (const key of ["checkIn", "checkOut", "adults", "children"]) params.delete(key);
    }

    const query = params.toString();
    window.history.replaceState(
      null,
      "",
      `${window.location.pathname}${query ? `?${query}` : ""}${window.location.hash}`
    );
  }, [checkIn, checkOut, adults, children]);

  return null;
}
