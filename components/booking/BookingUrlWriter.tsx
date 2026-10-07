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
 * описывает. Гости пишутся, только если гость их выбрал (`party`): поиск по датам не обрастает
 * «adults=1&children=0» — это допущение, которого гость не делал, и оно попадало бы в закладки.
 */
export function BookingUrlWriter() {
  const { checkIn, checkOut, party } = useBooking();

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const stay = stayQuery({ checkIn, checkOut, party });

    if (stay) {
      for (const [key, value] of new URLSearchParams(stay)) params.set(key, value);
    } else {
      for (const key of ["checkIn", "checkOut", "adults", "children"]) params.delete(key);
    }

    const query = params.toString();
    // Состояние записи истории передаём как есть, а не null: первый вызов идёт на монтировании,
    // раньше, чем Next подменяет replaceState и сам переносит своё состояние (__NA), — null стирал
    // его, и «Назад» на эту запись (из /booking, со страницы номера) менял адрес, но не страницу
    window.history.replaceState(
      window.history.state,
      "",
      `${window.location.pathname}${query ? `?${query}` : ""}${window.location.hash}`
    );
  }, [checkIn, checkOut, party]);

  return null;
}
