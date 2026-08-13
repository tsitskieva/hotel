"use client";

import { useEffect } from "react";
import { useBooking, type DateFocusTarget } from "@/components/booking/BookingProvider";

/**
 * Слушает переходы к #booking (клик «Проверить даты» в шапке) и просит DateCheckPanel поставить
 * фокус в «Заезд». Два независимых источника: hashchange покрывает обычный переход по ссылке,
 * click-делегирование — повторный клик, когда хэш уже #booking и hashchange поэтому не срабатывает.
 *
 * target указывает, какая именно полоса дат должна ответить: на странице номера это полоса
 * виджета ("section"), в каталоге — поисковая панель страницы ("rooms").
 */
export function HeaderCtaFocusBridge({ target }: { target: DateFocusTarget }) {
  const { requestDateFocus } = useBooking();

  useEffect(() => {
    function focusDateField() {
      requestDateFocus(target);
    }
    function onHashChange() {
      if (window.location.hash === "#booking") focusDateField();
    }
    function onClick(e: MouseEvent) {
      const el = e.target as HTMLElement;
      if (el.closest('a[href="#booking"]')) focusDateField();
    }
    window.addEventListener("hashchange", onHashChange);
    document.addEventListener("click", onClick);
    return () => {
      window.removeEventListener("hashchange", onHashChange);
      document.removeEventListener("click", onClick);
    };
  }, [requestDateFocus, target]);

  return null;
}
