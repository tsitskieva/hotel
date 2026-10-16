"use client";

import dynamic from "next/dynamic";
import { useRef } from "react";
import { secondaryButton } from "@/components/admin/rooms/roomAdmin";
import type { LocationPickerApi } from "@/components/admin/contacts/LocationPickerMap";
import type { MapPoint } from "@/components/map/yandexLeaflet";
import { coordinatesMapUrl } from "@/lib/hotelContactLinks";

const LocationPickerMap = dynamic(() => import("@/components/admin/contacts/LocationPickerMap"), { ssr: false });

/** Начальный вид, пока у объекта нет точки: округ отеля — а не вся Россия; на данные это не влияет */
const EMPTY_ZOOM = 9;
const DAGESTAN = { lat: 42.9, lng: 47.5 };

/**
 * Точка внешнего объекта на карте — тот же выбор точки, что у контактов (components/admin/contacts/LocationPickerMap.tsx, та же
 * основа карты, метка, крестик центра). Ввода координат руками нет: нажмите на карте или поставьте точку в центр карты.
 * Точка — часть черновика объекта и сохраняется вместе с ним кнопкой «Сохранить»; здесь ничего не пишется. Карту можно
 * двигать и приближать, не меняя точки; она меняется только кликом или кнопкой «в центр». Геокодера и расчёта расстояний нет.
 */
export function LeisurePointPicker({
  apiKey,
  point,
  title,
  hotelPoint,
  disabled,
  onChange,
}: {
  /** Ключ API Тайлов; пустой — карты нет, точку выбрать нельзя */
  apiKey: string;
  point: MapPoint | null;
  title: string;
  hotelPoint: MapPoint | null;
  disabled: boolean;
  onChange: (point: MapPoint | null) => void;
}) {
  const api = useRef<LocationPickerApi | null>(null);

  if (!apiKey) {
    return (
      <p className="text-sm opacity-70">
        Карта для выбора точки сейчас недоступна — не настроен доступ к картам (ключ API Тайлов). Сохранённая точка не меняется; без точки объект не показывается на карте и без неё нельзя включить кнопку «Построить маршрут».
      </p>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      <p id="leisure-picker-help" className="max-w-3xl text-sm opacity-70">
        Нажмите на карте место объекта — метка встанет туда. Без мыши: выберите карту клавишей Tab, двигайте её стрелками и нажмите «Поставить точку в центр карты» (центр отмечен крестиком). Точку
        выбирает разработчик по проверяемым источникам: для маршрута нужна доступная смотровая, вход или парковка, а не центр охраняемой территории.
      </p>
      <div className="relative h-80 overflow-hidden rounded-2xl border border-black/10 bg-accent-soft/30 md:h-96">
        <LocationPickerMap
          apiKey={apiKey}
          point={point}
          interactive={!disabled}
          markerLabel={title.trim() || "Объект"}
          ariaLabel="Карта для выбора точки объекта"
          emptyView={{ center: hotelPoint ?? DAGESTAN, zoom: EMPTY_ZOOM }}
          onPick={(picked) => onChange(picked)}
          onReady={(ready) => {
            api.current = ready;
          }}
        />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={disabled}
          aria-describedby="leisure-picker-help"
          onClick={() => {
            const center = api.current?.center();
            if (center) onChange(center);
          }}
          className={secondaryButton}
        >
          Поставить точку в центр карты
        </button>
        {point && (
          <button type="button" disabled={disabled} onClick={() => onChange(null)} className={secondaryButton}>
            Убрать точку
          </button>
        )}
      </div>
      <p aria-live="polite" className="text-sm">
        {point ? (
          <>
            Точка выбрана: {point.lat.toFixed(6)}, {point.lng.toFixed(6)}.{" "}
            <a href={coordinatesMapUrl(point)} target="_blank" rel="noopener noreferrer" className="text-accent underline underline-offset-2">
              Проверить на Яндекс Картах<span className="sr-only"> (откроется в новой вкладке)</span>
            </a>
          </>
        ) : (
          <span className="opacity-70">Точки нет: на карте объекта не будет, кнопка «Построить маршрут» недоступна.</span>
        )}
      </p>
    </div>
  );
}
