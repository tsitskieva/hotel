"use client";

import { useEffect, useRef } from "react";
import { useBooking } from "@/components/booking/BookingProvider";
import { BookingWidget } from "@/components/booking/BookingWidget";
import { hasStayDatesInSearch } from "@/components/booking/stayParams";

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
     приезжает к форме и не понимает, с чего начать.

     Даты из адреса (ссылка на главную с ?checkIn=...&checkOut=...#booking, задача 15) в
     контекст попадают отдельным эффектом (BookingUrlSync) и на самый первый вызов
     focusIfEmpty ещё могут не долететь — оба эффекта монтируются в одном цикле, но
     применяет их BookingUrlSync только в следующем рендере. Проверка датRef одна не
     отличает «дат нет» от «дата вот-вот появится», поэтому здесь же читаем и сам адрес:
     раз ссылка их несёт, календарь раскрывать незачем — список вариантов важнее. */
  useEffect(() => {
    function focusIfEmpty() {
      if (window.location.hash !== "#booking") return;
      if (datesRef.current.checkIn && datesRef.current.checkOut) return;
      if (hasStayDatesInSearch(new URLSearchParams(window.location.search))) return;
      requestDateFocus("section");
    }

    focusIfEmpty();
    window.addEventListener("hashchange", focusIfEmpty);
    return () => window.removeEventListener("hashchange", focusIfEmpty);
  }, [requestDateFocus]);

  return <BookingWidget />;
}
