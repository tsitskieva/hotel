"use client";

import { useEffect, useRef, useState, type ComponentType } from "react";
import type { ContactsLeafletMapProps } from "@/components/contacts/ContactsLeafletMap";

/** За сколько до экрана начинать загрузку Leaflet и тайлов */
const PRELOAD_MARGIN = "400px 0px";

type Props = Omit<ContactsLeafletMapProps, "onTileStatus"> & {
  /** Карту не удалось загрузить: модуль не пришёл или не загрузился ни один тайл */
  onUnavailable: () => void;
};

/**
 * Карта ниже первого экрана: Leaflet, его стили и тайлы грузятся, когда блок подходит к экрану. Ошибка
 * загрузки модуля и полный отказ тайлов сообщаются наверх (`onUnavailable`) — страница убирает карту и
 * оставляет адрес и ссылку на маршрут; бесконечного загрузчика нет, пока карта грузится, виден только
 * фон обёртки. Частичный сбой (потерян один-два тайла) карту не убирает.
 */
export function ContactsMap({ onUnavailable, ...mapProps }: Props) {
  const anchorRef = useRef<HTMLDivElement>(null);
  const [MapView, setMapView] = useState<ComponentType<ContactsLeafletMapProps> | null>(null);
  const unavailable = useRef(onUnavailable);
  useEffect(() => {
    unavailable.current = onUnavailable;
  });

  useEffect(() => {
    const anchor = anchorRef.current;
    if (!anchor) return;
    let cancelled = false;
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return;
        observer.disconnect();
        import("@/components/contacts/ContactsLeafletMap")
          .then((module) => {
            if (!cancelled) setMapView(() => module.default);
          })
          .catch(() => {
            if (!cancelled) unavailable.current();
          });
      },
      { rootMargin: PRELOAD_MARGIN }
    );
    observer.observe(anchor);
    return () => {
      cancelled = true;
      observer.disconnect();
    };
  }, []);

  return (
    <div ref={anchorRef} className="absolute inset-0">
      {MapView && <MapView {...mapProps} onTileStatus={(status) => status === "unavailable" && unavailable.current()} />}
    </div>
  );
}
