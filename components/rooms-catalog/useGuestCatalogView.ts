"use client";

import { useCallback, useSyncExternalStore } from "react";
import { CATALOG_VIEW_STORAGE_KEY, parseGuestCatalogView, type CatalogView } from "@/lib/roomsCatalogView";

/**
 * Вид каталога `/rooms`, выбранный гостем, — в `sessionStorage` вкладки (как подборка,
 * useRoomsShortlist.ts): переживает обновление и возврат со страницы номера, заканчивается вместе
 * с вкладкой, в `localStorage` и базу не попадает. Хранилище недоступно — выбор живёт в памяти
 * страницы, каталог работает с настройкой владельца без ошибки.
 *
 * Здесь только предпочтение гостя (`null` — не выбирал). Ширина окна в него не входит: на узком
 * экране сетка просто не применяется (CSS), а выбор остаётся и возвращается при расширении.
 * На сервере предпочтения нет: первая отрисовка — вид владельца, клиент подставляет выбор после
 * гидратации (useSyncExternalStore, без расхождения разметки); мигание до гидратации гасит
 * `RoomsViewBootstrap`.
 */

let cache: CatalogView | null | undefined;
const listeners = new Set<() => void>();

function snapshot(): CatalogView | null {
  if (cache !== undefined) return cache;
  try {
    cache = parseGuestCatalogView(window.sessionStorage.getItem(CATALOG_VIEW_STORAGE_KEY));
  } catch {
    cache = null;
  }
  return cache;
}

function save(next: CatalogView) {
  cache = next;
  try {
    window.sessionStorage.setItem(CATALOG_VIEW_STORAGE_KEY, next);
  } catch {
    // Хранилище недоступно — выбор остаётся в памяти до ухода со страницы
  }
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useGuestCatalogView() {
  const view = useSyncExternalStore(subscribe, snapshot, () => null);
  const choose = useCallback((next: CatalogView) => save(next), []);
  return { view, choose };
}
