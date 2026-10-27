"use client";

import { useEffect, useRef, useState } from "react";
import type { LeisureMapController } from "@/components/leisure/LeisureLeafletMap";
import { useLeafletMap } from "@/components/leisure/useLeafletMap";
import type { LeisurePageTexts, LeisurePlaceView } from "@/types/leisure";

/**
 * Карта объектов текущего фильтра и плашка выбранного: маркер → плашка с названием → «Подробнее» (крестик снимает выбор, вид карты
 * сохраняется; кнопка «Вернуть общий вид» появляется, только когда вид отличается от общего обзора, и по нажатию возвращает его). Камерой управляет Leaflet-компонент. Сама плашка — обычный элемент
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
  /** Вид карты отличается от общего обзора: только тогда нужна кнопка «Вернуть общий вид» */
  const [viewDiffers, setViewDiffers] = useState(false);
  const focusPlate = useRef(false);
  const plateButton = useRef<HTMLButtonElement>(null);
  const plate = useRef<HTMLDivElement>(null);
  const controller = useRef<LeisureMapController | null>(null);
  const failed = loadFailed || tilesFailed;

  useEffect(() => {
    if (failed) onUnavailable?.();
  }, [failed, onUnavailable]);

  // Выбранный объект, которого уже нет в составе фильтра, — не выбран
  const selected = places.find((place) => place.id === selectedId) ?? null;
  // Выбранный исчез из состава (смена фильтра) — выбор снимается совсем: вернувшееся место не должно оказаться выбранным само
  if (selectedId !== null && !selected) setSelectedId(null);

  useEffect(() => {
    if (selected && focusPlate.current) plateButton.current?.focus();
    focusPlate.current = false;
  }, [selected]);

  const mapPlaces = places.flatMap((place) => (place.coordinates ? [{ id: place.id, title: place.title, coordinates: place.coordinates }] : []));
  // Состав по содержимому сравнивает сам Leaflet-компонент: новая ссылка на массив при перерисовке вид карты не сбрасывает
  const firstFact = selected?.cardFacts[0]?.value;

  return (
    <div className="relative h-full w-full">
      {Leaflet && !failed && viewDiffers && (
        // Левый верхний угол: правый занят кнопками масштаба, нижние — логотипом и атрибуцией Яндекса. В разметке раньше маркеров — в порядке Tab
        <button
          type="button"
          onClick={() => {
            controller.current?.showAll();
            // Кнопка скрывается — фокус остаётся на карте, а не пропадает вместе с ней
            controller.current?.focusMap();
          }}
          className="absolute left-3 top-3 z-10 inline-flex min-h-10 cursor-pointer items-center rounded-xl bg-card px-3.5 text-sm font-medium shadow-md transition hover:bg-accent-soft focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        >
          {texts.resetViewLabel}
        </button>
      )}

      {Leaflet && !failed && (
        <Leaflet
          apiKey={apiKey}
          places={mapPlaces}
          hotelPoint={hotelPoint}
          hotelLabel={hotelLabel}
          selectedId={selected?.id ?? null}
          ariaLabel={texts.mapAriaLabel}
          mode={mode}
          controllerRef={controller}
          plateRef={plate}
          onViewChange={setViewDiffers}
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

      {/* Плашка стоит над логотипом и атрибуцией Яндекса (нижняя полоса карты ~56 px), а не поверх них */}
      <div aria-live="polite" className="pointer-events-none absolute inset-x-3 bottom-14 z-10 sm:right-auto sm:max-w-sm">
        {selected && !failed && (
          <div ref={plate} className="pointer-events-auto flex items-center gap-2 rounded-2xl bg-card p-3 pl-4 shadow-lg">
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
            <button
              type="button"
              onClick={() => {
                const id = selected.id;
                setSelectedId(null);
                // Плашка уходит вместе с фокусом: он возвращается на маркер этого места
                requestAnimationFrame(() => controller.current?.focusPlace(id));
              }}
              aria-label={`${texts.clearSelectionLabel}: ${selected.title}`}
              className="inline-flex h-10 w-10 shrink-0 cursor-pointer items-center justify-center rounded-full text-2xl leading-none transition hover:bg-accent-soft focus-visible:outline-2 focus-visible:outline-accent"
            >
              <span aria-hidden>×</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
