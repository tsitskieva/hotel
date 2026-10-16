"use client";

import dynamic from "next/dynamic";
import { useRef, useState } from "react";
import { primaryButton, secondaryButton } from "@/components/admin/rooms/roomAdmin";
import { useUnsavedGuard } from "@/components/admin/services/ui";
import type { LocationPickerApi } from "@/components/admin/contacts/LocationPickerMap";
import type { MapPoint } from "@/components/map/yandexLeaflet";
import { coordinatesMapUrl } from "@/lib/hotelContactLinks";

const LocationPickerMap = dynamic(() => import("@/components/admin/contacts/LocationPickerMap"), { ssr: false });

const samePoint = (a: MapPoint | null, b: MapPoint | null) =>
  a === b || (a !== null && b !== null && Math.abs(a.lat - b.lat) < 1e-7 && Math.abs(a.lng - b.lng) < 1e-7);

type Result = { ok: true } | { ok: false; text: string };

/**
 * Точка отеля на карте — защищена от случайного изменения. По умолчанию карта только для просмотра и масштабирования:
 * клик по ней ничего не меняет. «Изменить точку» включает отдельный режим — клик ставит ПРЕДВАРИТЕЛЬНУЮ метку, «Сохранить
 * точку» записывает только координаты (форма контактов и её несохранённые поля не затрагиваются), «Отмена» возвращает
 * сохранённую точку без записи. После записи или отмены режим выключается; отказ (устарело, ошибка, нет связи) оставляет
 * режим и метку как были, а причину называет. «Убрать точку» — отдельное действие с подтверждением, сохраняется сразу.
 *
 * Адрес и ссылка на карточку в Яндекс Картах точкой не меняются. Без мыши: карта — одна остановка Tab, стрелки двигают её,
 * «+» и «−» меняют масштаб, а метку в режиме изменения ставит кнопка «Поставить точку в центр карты» (центр отмечен крестиком).
 */
export function LocationPicker({
  apiKey,
  saved,
  markerLabel,
  disabled,
  onSave,
}: {
  /** Ключ API Тайлов; пустой — карты нет, точку выбрать нельзя */
  apiKey: string;
  /** Сохранённая точка; null — точки нет */
  saved: MapPoint | null;
  markerLabel: string;
  disabled: boolean;
  /** Записать точку (null — убрать): только координаты, версию и обновление экрана ведёт родитель */
  onSave: (point: MapPoint | null) => Promise<Result>;
}) {
  const api = useRef<LocationPickerApi | null>(null);
  const [editing, setEditing] = useState(false);
  // Предварительная метка режима изменения: пока не сохранена, сайт её не видит
  const [preview, setPreview] = useState<MapPoint | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ kind: "ok" | "error"; text: string } | null>(null);

  const changed = editing && preview !== null && !samePoint(preview, saved);
  useUnsavedGuard(changed && !busy);

  if (!apiKey) {
    return (
      <p className="text-sm opacity-70">
        Карта для выбора точки сейчас недоступна — не настроен доступ к картам. Сохранённая точка не изменится.
      </p>
    );
  }

  const shown = editing ? preview : saved;
  const locked = disabled || busy;

  function startEditing() {
    setNote(null);
    setPreview(saved);
    setEditing(true);
  }

  function cancel() {
    setEditing(false);
    setPreview(null);
    setNote(null);
    if (saved) api.current?.show(saved);
  }

  async function savePreview() {
    if (!preview) return;
    setBusy(true);
    setNote(null);
    const result = await onSave(preview);
    setBusy(false);
    if (result.ok) {
      setEditing(false);
      setPreview(null);
      setNote({ kind: "ok", text: "Точка сохранена. Карты на главной странице, странице «Об отеле» и в «Контактах» показывают новое расположение." });
    } else {
      setNote({ kind: "error", text: result.text });
    }
  }

  async function removePoint() {
    if (!window.confirm("Убрать точку? Карты на главной странице, странице «Об отеле» и в «Контактах» пропадут, останутся адрес и ссылка на маршрут. Действие сохраняется сразу.")) return;
    setBusy(true);
    setNote(null);
    const result = await onSave(null);
    setBusy(false);
    setNote(result.ok ? { kind: "ok", text: "Точка убрана и сохранена: карт на сайте теперь нет, остаются адрес и ссылка на маршрут." } : { kind: "error", text: result.text });
  }

  return (
    <div className="flex flex-col gap-3">
      <p id="location-picker-help" className="text-sm opacity-70 max-w-3xl">
        {editing
          ? "Нажмите на карте новое расположение отеля. Без мыши: выберите карту клавишей Tab, двигайте её стрелками, приближайте «+» и «−», затем нажмите «Поставить точку в центр карты» — центр отмечен крестиком."
          : "Карту можно двигать и приближать, расположение отеля она не меняет. Чтобы поставить точку заново, нажмите «Изменить точку»."}
      </p>
      <div className="relative h-80 md:h-96 overflow-hidden rounded-2xl border border-black/10 bg-accent-soft/30">
        <LocationPickerMap
          apiKey={apiKey}
          point={shown}
          interactive={editing && !locked}
          markerLabel={markerLabel}
          ariaLabel={editing ? "Карта для выбора новой точки отеля" : "Карта: сохранённая точка отеля"}
          onPick={(picked) => setPreview(picked)}
          onReady={(ready) => {
            api.current = ready;
          }}
        />
      </div>

      {editing ? (
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={locked}
            aria-describedby="location-picker-help"
            onClick={() => {
              const center = api.current?.center();
              if (center) setPreview(center);
            }}
            className={secondaryButton}
          >
            Поставить точку в центр карты
          </button>
          <button type="button" disabled={locked || !changed} onClick={() => void savePreview()} className={primaryButton}>
            {busy ? "Сохраняем…" : "Сохранить точку"}
          </button>
          <button type="button" disabled={busy || disabled} onClick={cancel} className={secondaryButton}>
            Отмена
          </button>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" disabled={locked} onClick={startEditing} className={secondaryButton}>
            Изменить точку
          </button>
          {saved && (
            <button type="button" disabled={locked} onClick={() => void removePoint()} className={secondaryButton}>
              Убрать точку
            </button>
          )}
        </div>
      )}

      <div aria-live="polite" className="text-sm">
        {note && <p className={note.kind === "error" ? "text-red-700" : "font-medium"}>{note.text}</p>}
        {editing ? (
          <p className="opacity-70">
            {changed
              ? "Выбрана новая точка — пока это предварительная метка. На сайте она появится после «Сохранить точку»."
              : "Метка стоит на сохранённой точке. Нажмите на карте новое место."}
          </p>
        ) : (
          !note && (
            <p className="opacity-70">
              {saved
                ? "На карте — сохранённая точка отеля."
                : "Точки ещё нет: карт на главной странице, странице «Об отеле» и в «Контактах» пока нет, остаются адрес и ссылка на маршрут. Нажмите «Изменить точку» и выберите место на карте."}
            </p>
          )
        )}
        {saved && !editing && (
          <a
            href={coordinatesMapUrl(saved)}
            target="_blank"
            rel="noopener noreferrer"
            className="mt-1 inline-block text-accent underline underline-offset-2"
          >
            Проверить сохранённую точку на Яндекс Картах
            <span className="sr-only"> (откроется в новой вкладке)</span>
          </a>
        )}
      </div>
    </div>
  );
}
