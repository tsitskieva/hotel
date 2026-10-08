"use client";

import { useSyncExternalStore } from "react";

/**
 * Совпадает ли окно с `(min-width: …)`. Значение берётся из того же медиа-запроса, что и
 * брейкпоинты Tailwind (`md` = 48rem), поэтому разметка и поведение переключаются на одной ширине.
 * На сервере — `false`: компоненты, которым это нужно, при первой отрисовке закрыты.
 */
export function useMinWidth(query: string): boolean {
  return useSyncExternalStore(
    (notify) => {
      const media = window.matchMedia(query);
      media.addEventListener("change", notify);
      return () => media.removeEventListener("change", notify);
    },
    () => window.matchMedia(query).matches,
    () => false
  );
}
