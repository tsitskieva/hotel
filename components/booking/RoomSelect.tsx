"use client";

import { useCatalog } from "@/components/catalog/CatalogProvider";

interface Props {
  value: string | null;
  onChange: (roomId: string) => void;
  disabled?: boolean;
}

export function RoomSelect({ value, onChange, disabled }: Props) {
  const { rooms } = useCatalog();

  return (
    <label className="block">
      <span className="block text-sm font-medium mb-1.5">Номер</span>
      <select
        value={value ?? ""}
        onChange={(e) => onChange(e.target.value)}
        disabled={disabled}
        className="w-full rounded-xl border border-black/10 bg-card px-4 py-3 text-sm disabled:opacity-70 disabled:cursor-not-allowed"
      >
        <option value="" disabled>
          Выберите номер
        </option>
        {rooms.map((room) => (
          <option key={room.id} value={room.id}>
            {room.name} — от {room.pricePerNight.toLocaleString("ru-RU")} ₽/ночь
          </option>
        ))}
      </select>
    </label>
  );
}
