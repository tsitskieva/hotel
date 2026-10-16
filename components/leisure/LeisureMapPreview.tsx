"use client";

import { useEffect, useRef, useState } from "react";
import { useLeafletMap } from "@/components/leisure/useLeafletMap";
import type { LeisurePageTexts, LeisurePlaceView } from "@/types/leisure";

/** За сколько до экрана начинать загрузку Leaflet и тайлов */
const PRELOAD_MARGIN = "300px 0px";

/**
 * Компактное превью настоящей карты на телефоне: те же маркеры, что в полной карте, но без управления — жестов, кнопок и
 * фокуса нет (контейнер `inert`), действие одно — кнопка «Открыть карту» рядом. Карта грузится, только когда блок подходит к
 * экрану. Пока открыт диалог с полной картой, превью снимается (`paused`): два экземпляра Leaflet одновременно не живут.
 * Тайлы не отвечают — `onUnavailable`, родитель убирает превью и кнопку.
 */
export function LeisureMapPreview({
  apiKey,
  places,
  hotelPoint,
  hotelLabel,
  texts,
  paused,
  onUnavailable,
}: {
  apiKey: string;
  places: LeisurePlaceView[];
  hotelPoint: { lat: number; lng: number } | null;
  hotelLabel: string;
  texts: LeisurePageTexts["map"];
  paused: boolean;
  onUnavailable: () => void;
}) {
  const { Leaflet, loadFailed } = useLeafletMap();
  const anchor = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(false);
  const [tilesFailed, setTilesFailed] = useState(false);
  const failed = loadFailed || tilesFailed;

  useEffect(() => {
    const element = anchor.current;
    if (!element) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setNear(true);
          observer.disconnect();
        }
      },
      { rootMargin: PRELOAD_MARGIN }
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (failed) onUnavailable();
  }, [failed, onUnavailable]);

  const mapPlaces = places.flatMap((place) => (place.coordinates ? [{ id: place.id, title: place.title, coordinates: place.coordinates }] : []));

  return (
    <div ref={anchor} aria-label={texts.previewLabel} role="img" className="relative h-44 overflow-hidden rounded-2xl bg-accent-soft/30">
      {/* inert: ни фокуса, ни жестов — это превью, а не вторая карта; управляет кнопка «Открыть карту» */}
      <div inert className="absolute inset-0 [&_.leaflet-control-container]:hidden">
        {near && !paused && Leaflet && !failed && (
          <Leaflet
            apiKey={apiKey}
            places={mapPlaces}
            hotelPoint={hotelPoint}
            hotelLabel={hotelLabel}
            selectedId={null}
            ariaLabel={texts.previewLabel}
            mode="preview"
            onSelect={() => {}}
            onStatus={(status) => status === "failed" && setTilesFailed(true)}
          />
        )}
      </div>
    </div>
  );
}
