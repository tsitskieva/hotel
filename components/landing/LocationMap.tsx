"use client";

import { useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import type { LocationLeafletMapProps } from "@/components/landing/LocationLeafletMap";

const LocationLeafletMap = dynamic(() => import("@/components/landing/LocationLeafletMap"), { ssr: false });

/** За сколько до экрана начинать загрузку Leaflet и тайлов */
const PRELOAD_MARGIN = "400px 0px";

/**
 * Карта ниже первого экрана: Leaflet, его стили и тайлы загружаются, только когда блок
 * подходит к экрану. Без ключа тайлов карты нет — остаётся фон обёртки.
 */
export function LocationMap(props: LocationLeafletMapProps) {
  const anchorRef = useRef<HTMLDivElement>(null);
  const [nearViewport, setNearViewport] = useState(false);

  useEffect(() => {
    const anchor = anchorRef.current;
    if (!anchor || !props.apiKey) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setNearViewport(true);
          observer.disconnect();
        }
      },
      { rootMargin: PRELOAD_MARGIN },
    );
    observer.observe(anchor);
    return () => observer.disconnect();
  }, [props.apiKey]);

  return (
    <div ref={anchorRef} className="absolute inset-0">
      {nearViewport && props.apiKey && <LocationLeafletMap {...props} />}
    </div>
  );
}
