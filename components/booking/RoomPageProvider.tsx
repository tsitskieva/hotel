"use client";

import { useEffect, type ReactNode } from "react";
import { BookingProvider, useBooking } from "@/components/booking/BookingProvider";

/* Слушает переходы к #booking (клик "Проверить даты" в шапке) и просит DateCheckPanel
   поставить фокус в "Заезд". Два независимых источника: hashchange покрывает обычный переход
   по ссылке, click-делегирование — повторный клик, когда хэш уже #booking и hashchange поэтому
   не срабатывает. */
function HeaderCtaFocusBridge() {
  const { requestDateFocus } = useBooking();

  useEffect(() => {
    function focusDateField() {
      requestDateFocus("section");
    }
    function onHashChange() {
      if (window.location.hash === "#booking") focusDateField();
    }
    function onClick(e: MouseEvent) {
      const target = e.target as HTMLElement;
      if (target.closest('a[href="#booking"]')) focusDateField();
    }
    window.addEventListener("hashchange", onHashChange);
    document.addEventListener("click", onClick);
    return () => {
      window.removeEventListener("hashchange", onHashChange);
      document.removeEventListener("click", onClick);
    };
  }, [requestDateFocus]);

  return null;
}

/* Даты/гости пишутся в адрес страницы номера тем же приёмом, что shareDatesInUrl в Hero.tsx
   (URLSearchParams + history.replaceState — состояние уже в контексте, перерисовывать страницу
   ради адресной строки незачем). Здесь это постоянный эффект, а не действие по кнопке: у
   narrow-варианта DateCheckPanel нет кнопки submit (variant="bar" её не рендерит). Единственный
   потребитель — HeaderLogoLink: он не может прочитать useBooking() (шапка вне дерева провайдера),
   поэтому читает актуальные даты из window.location.search в момент клика. */
function RoomUrlSync() {
  const { checkIn, checkOut, adults, children } = useBooking();

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (checkIn) params.set("checkIn", checkIn);
    else params.delete("checkIn");
    if (checkOut) params.set("checkOut", checkOut);
    else params.delete("checkOut");
    params.set("adults", String(adults));
    params.set("children", String(children));
    const query = params.toString();
    window.history.replaceState(
      null,
      "",
      `${window.location.pathname}${query ? `?${query}` : ""}${window.location.hash}`
    );
  }, [checkIn, checkOut, adults, children]);

  return null;
}

/* Страница номера живёт вне главной, поэтому несёт собственный провайдер: номер зафиксирован,
   виджет сразу раскрыт, список вариантов не показывается. Оборачивает ВСЮ страницу, а не только
   колонку с виджетом — intro и breadcrumb тоже читают useBooking() (кнопка "Проверить даты",
   ссылка "Главная" с сохранением дат). */
export function RoomPageProvider({ roomId, children }: { roomId: string; children: ReactNode }) {
  return (
    <BookingProvider initialRoomId={roomId} initialStep="rooms" lockRoom>
      <HeaderCtaFocusBridge />
      <RoomUrlSync />
      {children}
    </BookingProvider>
  );
}
