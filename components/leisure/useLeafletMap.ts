import { useEffect, useState, type ComponentType } from "react";
import type { LeisureLeafletMapProps } from "@/components/leisure/LeisureLeafletMap";

/**
 * Загрузка Leaflet-компонента при первом показе карты (Leaflet обращается к window при импорте, поэтому не через SSR).
 * Не загрузился — `failed`: карта заменяется сообщением, каталог рядом работает.
 */
export function useLeafletMap(): { Leaflet: ComponentType<LeisureLeafletMapProps> | null; loadFailed: boolean } {
  const [Leaflet, setLeaflet] = useState<ComponentType<LeisureLeafletMapProps> | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  useEffect(() => {
    let cancelled = false;
    import("@/components/leisure/LeisureLeafletMap")
      .then((module) => {
        if (!cancelled) setLeaflet(() => module.default);
      })
      .catch(() => {
        if (!cancelled) setLoadFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);
  return { Leaflet, loadFailed };
}
