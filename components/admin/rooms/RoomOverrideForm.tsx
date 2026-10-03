"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { formatPrice, guestsGenitive } from "@/components/booking/formatting";
import { apiErrorMessage } from "@/components/admin/bookings/bookingFormat";
import type { ResolvedRoom } from "@/types";

const fieldClass =
  "w-full rounded-xl border border-black/10 bg-background px-3 py-2.5 text-sm outline-none focus:border-accent";
const secondaryButton =
  "rounded-xl border border-black/10 px-4 py-2 text-sm hover:bg-accent-soft/60 transition disabled:opacity-50 disabled:hover:bg-transparent";

/**
 * Карточка типа номера: администратор меняет цену, описание и снимает номер с продажи.
 * Структурные поля (фото, вместимость, количество номеров, удобства) показаны только для чтения —
 * они задаются при настройке сайта под отель; редактор категории — этап 6 задачи 20.
 */
export function RoomOverrideForm({
  room,
  defaults,
}: {
  room: ResolvedRoom;
  /**
   * Исходные значения, зафиксированные при переключении на базу: их видно как «исходные» и к
   * ним можно вернуться. Нет — вернуться не к чему
   */
  defaults?: { pricePerNight: number; description: string };
}) {
  const router = useRouter();
  const [price, setPrice] = useState(String(room.pricePerNight));
  const [description, setDescription] = useState(room.description);
  const [isActive, setIsActive] = useState(room.isActive);
  const [saving, setSaving] = useState(false);
  const [state, setState] = useState<"idle" | "saved" | "error">("idle");
  const [error, setError] = useState<string | null>(null);

  const priceNumber = Number(price);
  const priceValid = Number.isInteger(priceNumber) && priceNumber >= 0;
  const changed =
    priceNumber !== room.pricePerNight || description.trim() !== room.description || isActive !== room.isActive;
  const isDefault =
    defaults !== undefined && priceNumber === defaults.pricePerNight && description.trim() === defaults.description;

  async function save(next?: { pricePerNight: number | null; description: string | null; isActive: boolean }) {
    setSaving(true);
    setError(null);
    setState("idle");

    const body = next ?? {
      // Значение совпало с исходным — храним null, чтобы правка конфига снова подхватилась
      pricePerNight: priceNumber === defaults?.pricePerNight ? null : priceNumber,
      description: description.trim() === defaults?.description ? null : description.trim(),
      isActive,
    };

    try {
      const res = await fetch(`/api/admin/rooms/${room.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (res.status === 401) {
        router.push("/admin/login");
        return;
      }
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(apiErrorMessage(data.error));
        setState("error");
        return;
      }
      setPrice(String(data.room.pricePerNight));
      setDescription(data.room.description);
      setIsActive(data.room.isActive);
      setState("saved");
      router.refresh();
    } catch {
      setError("Нет связи с сервером. Попробуйте ещё раз.");
      setState("error");
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="bg-card rounded-2xl shadow-sm p-5 md:p-6 flex flex-col gap-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">{room.name}</h2>
          <p className="text-xs opacity-60">
            {room.unitsCount} шт. · до {room.capacity} {guestsGenitive(room.capacity)} · {room.area} м² ·{" "}
            {room.layoutDetail}
          </p>
        </div>
        {!isActive && (
          <span className="rounded-full bg-black/5 px-3 py-1 text-xs font-medium text-black/60">Снят с продажи</span>
        )}
      </div>

      <div className="grid gap-4 sm:grid-cols-[12rem_1fr]">
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`price-${room.id}`} className="text-sm font-medium">
            Цена за ночь, ₽
          </label>
          <input
            id={`price-${room.id}`}
            type="number"
            min={0}
            step={100}
            value={price}
            onChange={(e) => {
              setPrice(e.target.value);
              setState("idle");
            }}
            aria-invalid={!priceValid || undefined}
            className={fieldClass}
          />
          <p className="text-xs opacity-60">
            {defaults && (isDefault ? "Как в исходных данных" : `Исходная: ${formatPrice(defaults.pricePerNight)}`)}
          </p>
        </div>

        <div className="flex flex-col gap-1.5">
          <label htmlFor={`description-${room.id}`} className="text-sm font-medium">
            Короткое описание
          </label>
          <textarea
            id={`description-${room.id}`}
            rows={3}
            maxLength={500}
            value={description}
            onChange={(e) => {
              setDescription(e.target.value);
              setState("idle");
            }}
            className={fieldClass}
          />
          <p className="text-xs opacity-60">Показывается в карточке номера на сайте</p>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={() => save()}
          disabled={saving || !changed || !priceValid}
          className="rounded-xl bg-accent text-white px-5 py-2.5 text-sm font-medium hover:brightness-110 transition disabled:opacity-50"
        >
          {saving ? "Сохраняем…" : "Сохранить"}
        </button>

        <button
          type="button"
          onClick={() => save({ pricePerNight: null, description: null, isActive })}
          disabled={saving || !defaults || (isDefault && !room.isCustomised)}
          className={secondaryButton}
        >
          Вернуть исходные
        </button>

        <button
          type="button"
          onClick={() => save({ pricePerNight: priceNumber, description: description.trim(), isActive: !isActive })}
          disabled={saving}
          className={secondaryButton}
        >
          {isActive ? "Снять с продажи" : "Вернуть в продажу"}
        </button>

        <p aria-live="polite" className="text-sm">
          {state === "saved" && <span className="opacity-60">Сохранено</span>}
          {state === "error" && <span className="text-red-600">{error}</span>}
        </p>
      </div>

      {!priceValid && (
        <p role="alert" className="text-sm text-red-600">
          Цена — целое число рублей, не меньше нуля.
        </p>
      )}
    </section>
  );
}
