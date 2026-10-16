import { useSyncExternalStore } from "react";

const QUERY = "(min-width: 768px)";

function subscribe(onChange: () => void) {
  const media = window.matchMedia(QUERY);
  media.addEventListener("change", onChange);
  return () => media.removeEventListener("change", onChange);
}

/**
 * Широкий ли экран (с md). До гидратации и на сервере — null: карта не знает, в каком виде показываться, и
 * разметка нейтральна (высоту держит CSS). Один экземпляр Leaflet на страницу — в странице на широком экране
 * или в диалоге на телефоне, не оба сразу.
 */
export function useIsDesktop(): boolean | null {
  return useSyncExternalStore(
    subscribe,
    () => window.matchMedia(QUERY).matches,
    () => null
  );
}
