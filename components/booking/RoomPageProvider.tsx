"use client";

import type { ReactNode } from "react";
import { BookingProvider } from "@/components/booking/BookingProvider";
import { BookingUrlWriter } from "@/components/booking/BookingUrlWriter";
import type { BookingMode } from "@/lib/bookingMode";

/* Страница номера живёт вне главной, поэтому несёт собственный провайдер: номер зафиксирован,
   виджет сразу раскрыт, список вариантов не показывается. Оборачивает ВСЮ страницу, а не только
   колонку с виджетом — intro и breadcrumb тоже читают useBooking() (кнопка "Проверить даты",
   ссылка "Главная" с сохранением дат).

   Запись дат в адрес — общий с каталогом /rooms механизм (BookingUrlWriter.tsx): её читает кнопка «Забронировать» в шапке. */
export function RoomPageProvider({
  roomId,
  bookingMode,
  children,
}: {
  roomId: string;
  bookingMode: BookingMode;
  children: ReactNode;
}) {
  return (
    <BookingProvider initialRoomId={roomId} initialStep="rooms" lockRoom bookingMode={bookingMode}>
      <BookingUrlWriter />
      {children}
    </BookingProvider>
  );
}
