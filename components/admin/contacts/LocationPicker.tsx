"use client";

import dynamic from "next/dynamic";
import { useRef } from "react";
import { secondaryButton } from "@/components/admin/rooms/roomAdmin";
import type { LocationPickerApi } from "@/components/admin/contacts/LocationPickerMap";
import type { MapPoint } from "@/components/map/yandexLeaflet";
import { coordinatesMapUrl } from "@/lib/hotelContactLinks";

const LocationPickerMap = dynamic(() => import("@/components/admin/contacts/LocationPickerMap"), { ssr: false });

const samePoint = (a: MapPoint | null, b: MapPoint | null) =>
  a === b || (a !== null && b !== null && Math.abs(a.lat - b.lat) < 1e-7 && Math.abs(a.lng - b.lng) < 1e-7);

/**
 * Выбор точки отеля на карте: та же карта, что на главной, без ввода координат. Точка — часть
 * формы контактов и сохраняется вместе с ней. Ссылки на Яндекс Карты и адрес выбор точки не меняет.
 */
export function LocationPicker({
  apiKey,
  point,
  saved,
  markerLabel,
  disabled,
  onChange,
}: {
  /** Ключ API Тайлов; пустой — карты нет, точку выбрать нельзя */
  apiKey: string;
  /** Выбранная в форме точка */
  point: MapPoint | null;
  /** Сохранённая точка — к ней можно вернуться */
  saved: MapPoint | null;
  markerLabel: string;
  disabled: boolean;
  onChange: (point: MapPoint) => void;
}) {
  const api = useRef<LocationPickerApi | null>(null);
  const moved = !samePoint(point, saved);

  if (!apiKey) {
    return (
      <p className="text-sm opacity-70">
        Карта для выбора точки сейчас недоступна — не настроен доступ к картам. Сохранённая точка не изменится.
      </p>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      <p id="location-picker-help" className="text-sm opacity-70 max-w-3xl">
        Нажмите на карте место, где стоит отель, — метка переместится туда. Без мыши: выберите карту клавишей Tab,
        двигайте её стрелками, приближайте клавишами «+» и «−», затем нажмите «Поставить точку в центр карты» — центр
        отмечен крестиком.
      </p>
      <div className="relative h-80 md:h-96 overflow-hidden rounded-2xl border border-black/10 bg-accent-soft/30">
        <LocationPickerMap
          apiKey={apiKey}
          point={point}
          markerLabel={markerLabel}
          ariaLabel="Карта для выбора точки отеля"
          onPick={(picked) => {
            if (!disabled) onChange(picked);
          }}
          onReady={(ready) => {
            api.current = ready;
          }}
        />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={disabled}
          aria-describedby="location-picker-help"
          onClick={() => {
            const center = api.current?.center();
            if (center) onChange(center);
          }}
          className={secondaryButton}
        >
          Поставить точку в центр карты
        </button>
        {moved && saved && (
          <button
            type="button"
            disabled={disabled}
            onClick={() => {
              onChange(saved);
              api.current?.show(saved);
            }}
            className={secondaryButton}
          >
            Вернуть сохранённую точку
          </button>
        )}
      </div>
      <div aria-live="polite" className="text-sm">
        {moved ? (
          <p className="font-medium">
            Выбрана новая точка. Она сохранится вместе с остальными данными — кнопкой «Сохранить» внизу страницы.
          </p>
        ) : (
          <p className="opacity-70">{saved ? "На карте — сохранённая точка отеля." : "Точка ещё не выбрана — карты на главной пока нет."}</p>
        )}
        {point && (
          <a
            href={coordinatesMapUrl(point)}
            target="_blank"
            rel="noopener noreferrer"
            className="mt-1 inline-block text-accent underline underline-offset-2"
          >
            Проверить {moved ? "выбранную" : "сохранённую"} точку на Яндекс Картах
            <span className="sr-only"> (откроется в новой вкладке)</span>
          </a>
        )}
      </div>
    </div>
  );
}
