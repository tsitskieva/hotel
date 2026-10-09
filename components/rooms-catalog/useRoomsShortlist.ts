"use client";

import { useCallback, useSyncExternalStore } from "react";
import { parseShortlist, serializeShortlist, toggleShortlist } from "@/lib/roomsShortlist";

/**
 * Подборка каталога `/rooms` в sessionStorage вкладки: переживает обновление страницы, «Назад»
 * из `/booking` и уход на страницу номера с возвратом по крошкам или логотипу — и заканчивается
 * вместе с вкладкой. В базу и между устройствами не уходит. В `/booking` подборка переезжает
 * адресом (`shortlist=`), сам `/booking` её здесь не меняет.
 *
 * Хранилище может быть недоступно (приватный режим, запрет сайта) — тогда подборка живёт
 * в памяти страницы. На сервере подборки нет никогда: первая отрисовка всегда пустая, клиент
 * дорисовывает её после гидратации (useSyncExternalStore, без расхождения разметки).
 */

const STORAGE_KEY = "panorama.roomsShortlist";
const EMPTY: readonly string[] = [];

let cache: readonly string[] | null = null;
const listeners = new Set<() => void>();

function snapshot(): readonly string[] {
  if (cache) return cache;
  try {
    cache = parseShortlist(window.sessionStorage.getItem(STORAGE_KEY));
  } catch {
    cache = EMPTY;
  }
  return cache;
}

function save(next: readonly string[]) {
  cache = next;
  try {
    const value = serializeShortlist(next);
    if (value) window.sessionStorage.setItem(STORAGE_KEY, value);
    else window.sessionStorage.removeItem(STORAGE_KEY);
  } catch {
    // Хранилище недоступно — подборка остаётся в памяти до ухода со страницы
  }
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/**
 * `knownIds` — категории, которые сейчас есть в каталоге: подборка показывается и пишется только
 * в их пределах, исчезнувшая из каталога категория отбрасывается при следующей записи.
 */
export function useRoomsShortlist(knownIds: readonly string[]) {
  const stored = useSyncExternalStore(subscribe, snapshot, () => EMPTY);
  const ids = stored.filter((id) => knownIds.includes(id));

  const toggle = useCallback(
    (id: string) => save(toggleShortlist(snapshot().filter((current) => knownIds.includes(current)), id)),
    [knownIds]
  );

  /** Убрать одну категорию (крестик в раскрытой панели); остальные остаются */
  const remove = useCallback(
    (id: string) => save(snapshot().filter((current) => current !== id && knownIds.includes(current))),
    [knownIds]
  );

  const clear = useCallback(() => save(EMPTY), []);

  return { ids, toggle, remove, clear };
}
