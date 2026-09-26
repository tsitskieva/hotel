"use client";

import type { ReactNode } from "react";
import { BookingProvider } from "@/components/booking/BookingProvider";
import { BookingUrlWriter } from "@/components/booking/BookingUrlWriter";
import { HeaderCtaFocusBridge } from "@/components/booking/HeaderCtaFocusBridge";
import type { BookingMode } from "@/lib/bookingMode";

/* Страница номера живёт вне главной, поэтому несёт собственный провайдер: номер зафиксирован,
   виджет сразу раскрыт, список вариантов не показывается. Оборачивает ВСЮ страницу, а не только
   колонку с виджетом — intro и breadcrumb тоже читают useBooking() (кнопка "Проверить даты",
   ссылка "Главная" с сохранением дат).

   Фокус по клику в шапке и запись дат в адрес — общие с каталогом /rooms механизмы,
   см. HeaderCtaFocusBridge.tsx и BookingUrlWriter.tsx. */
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
      <HeaderCtaFocusBridge target="section" />
      <BookingUrlWriter />
      {children}
    </BookingProvider>
  );
}
