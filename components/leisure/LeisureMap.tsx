"use client";

import { useEffect, useRef, useState } from "react";
import { useLeafletMap } from "@/components/leisure/useLeafletMap";
import type { LeisurePageTexts, LeisurePlaceView } from "@/types/leisure";

/**
 * Карта объектов текущего фильтра и плашка выбранного: маркер → плашка с названием → «Подробнее». Сама плашка — обычный элемент
 * страницы у нижнего края карты, а не Leaflet-popup: она доступна скринридеру, не едет при сдвиге и масштабе и одинаково
 * устроена в странице и в полноэкранной карте на телефоне. Leaflet грузится при первом показе; не загрузился или не отвечают
 * тайлы (общее правило lib/mapTileStatus.ts) — вместо карты короткое сообщение, а родитель получает `onUnavailable`.
 */
export function LeisureMap({
  apiKey,
  places,
  hotelPoint,
  hotelLabel,
  texts,
  mode,
  onDetails,
  onUnavailable,
}: {
  apiKey: string;
  /** Внешние объекты фильтра с координатами */
  places: LeisurePlaceView[];
  hotelPoint: { lat: number; lng: number } | null;
  hotelLabel: string;
  texts: LeisurePageTexts["map"];
  mode: "page" | "dialog";
  onDetails: (place: LeisurePlaceView, opener: HTMLElement) => void;
  onUnavailable?: () => void;
}) {
  const { Leaflet, loadFailed } = useLeafletMap();
  const [tilesFailed, setTilesFailed] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const focusPlate = useRef(false);
  const plateButton = useRef<HTMLButtonElement>(null);
  const failed = loadFailed || tilesFailed;

  useEffect(() => {
    if (failed) onUnavailable?.();
  }, [failed, onUnavailable]);

  // Выбранный объект, которого уже нет в составе фильтра, — не выбран
  const selected = places.find((place) => place.id === selectedId) ?? null;

  useEffect(() => {
    if (selected && focusPlate.current) plateButton.current?.focus();
    focusPlate.current = false;
  }, [selected]);

  const mapPlaces = places.flatMap((place) => (place.coordinates ? [{ id: place.id, title: place.title, coordinates: place.coordinates }] : []));
  const firstFact = selected?.cardFacts[0]?.value;

  return (
    <div className="relative h-full w-full">
      {Leaflet && !failed && (
        <Leaflet
          apiKey={apiKey}
          places={mapPlaces}
          hotelPoint={hotelPoint}
          hotelLabel={hotelLabel}
          selectedId={selected?.id ?? null}
          ariaLabel={texts.mapAriaLabel}
          mode={mode}
          onSelect={(id, viaKeyboard) => {
            focusPlate.current = viaKeyboard && id !== null;
            setSelectedId(id);
          }}
          onStatus={(status) => status === "failed" && setTilesFailed(true)}
        />
      )}

      {failed && (
        <div role="status" className="absolute inset-0 z-10 flex items-center justify-center bg-accent-soft/60 p-6 text-center text-sm text-foreground/80">
          {texts.unavailable}
        </div>
      )}

      <div aria-live="polite" className="pointer-events-none absolute inset-x-3 bottom-3 z-10 sm:right-auto sm:max-w-sm">
        {selected && !failed && (
          <div className="pointer-events-auto flex items-center gap-3 rounded-2xl bg-card p-3 pl-4 shadow-lg">
            <div className="min-w-0 flex-1">
              <p className="break-words text-base font-semibold leading-snug">{selected.title}</p>
              <p className="mt-0.5 break-words text-xs text-foreground/70">
                {selected.categoryLabel}
                {firstFact ? ` · ${firstFact}` : ""}
              </p>
            </div>
            <button
              ref={plateButton}
              type="button"
              data-leisure-plate-button
              onClick={(event) => onDetails(selected, event.currentTarget)}
              aria-label={`${texts.detailsLabel}: ${selected.title}`}
              className="inline-flex min-h-10 shrink-0 cursor-pointer items-center rounded-xl bg-accent-deep px-4 text-sm font-medium text-background transition hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            >
              {texts.detailsLabel}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
