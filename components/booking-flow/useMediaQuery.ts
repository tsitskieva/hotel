"use client";

import { useSyncExternalStore } from "react";

/** Границы страницы заявки: телефон — как на всём сайте, боковая «Ваша заявка» — с 1080 px */
export const PHONE_QUERY = "(max-width: 767px)";
export const SUMMARY_COLUMN_QUERY = "(min-width: 1080px)";

/** Подписка на media query; на сервере и до гидрации — `false`: панели и шторки открываются только после действия гостя */
export function useMediaQuery(query: string): boolean {
  return useSyncExternalStore(
    (notify) => {
      const list = window.matchMedia(query);
      list.addEventListener("change", notify);
      return () => list.removeEventListener("change", notify);
    },
    () => window.matchMedia(query).matches,
    () => false
  );
}
