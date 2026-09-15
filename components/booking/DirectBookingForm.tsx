"use client";

import { useEffect, useRef } from "react";
import { useBooking } from "@/components/booking/BookingProvider";
import { BookingWidget } from "@/components/booking/BookingWidget";

export function DirectBookingForm() {
  const { checkIn, checkOut, requestDateFocus } = useBooking();

  // Читаем даты через ref: эффект должен срабатывать на переход по ссылке,
  // а не каждый раз, когда гость заполняет очередное поле.
  const datesRef = useRef({ checkIn, checkOut });
  useEffect(() => {
    datesRef.current = { checkIn, checkOut };
  }, [checkIn, checkOut]);

  /* Точка входа из шапки: «Проверить даты» ведёт на #booking. Если дат ещё нет,
     виджет остаётся свёрнутым, а курсор встаёт в поле «Заезд» — иначе гость
     приезжает к форме и не понимает, с чего начать. */
  useEffect(() => {
    function focusIfEmpty() {
      if (window.location.hash !== "#booking") return;
      if (datesRef.current.checkIn && datesRef.current.checkOut) return;
      requestDateFocus("section");
    }

    focusIfEmpty();
    window.addEventListener("hashchange", focusIfEmpty);
    return () => window.removeEventListener("hashchange", focusIfEmpty);
  }, [requestDateFocus]);

  return <BookingWidget proceedLabel="Продолжить" />;
}
