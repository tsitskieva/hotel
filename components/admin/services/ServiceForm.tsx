"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { formatServicePrice } from "@/components/booking/formatting";
import { apiErrorMessage } from "@/components/admin/bookings/bookingFormat";
import type { ServiceRecord, ServiceUnit } from "@/types";

const fieldClass =
  "w-full rounded-xl border border-black/10 bg-background px-3 py-2.5 text-sm outline-none focus:border-accent";
const secondaryButton =
  "rounded-xl border border-black/10 px-4 py-2 text-sm hover:bg-accent-soft/60 transition disabled:opacity-50 disabled:hover:bg-transparent";

/** Как считается цена услуги в брони — те же правила, что в lib/pricing.ts */
export const UNIT_LABELS: Record<ServiceUnit, string> = {
  once: "Разово за бронь",
  per_night: "За каждую ночь",
  per_person: "С человека",
  per_person_per_night: "С человека за ночь",
};

export function ServiceForm({ service }: { service?: ServiceRecord }) {
  const router = useRouter();
  const isNew = !service;

  const [name, setName] = useState(service?.name ?? "");
  const [description, setDescription] = useState(service?.description ?? "");
  const [price, setPrice] = useState(String(service?.price ?? ""));
  const [unit, setUnit] = useState<ServiceUnit>(service?.unit ?? "once");
  const [saving, setSaving] = useState(false);
  const [state, setState] = useState<"idle" | "saved" | "error">("idle");
  const [error, setError] = useState<string | null>(null);

  const priceNumber = Number(price);
  const valid = name.trim().length > 0 && price !== "" && Number.isInteger(priceNumber) && priceNumber >= 0;
  const changed =
    isNew ||
    name.trim() !== service.name ||
    description.trim() !== service.description ||
    priceNumber !== service.price ||
    unit !== service.unit;

  async function send(url: string, method: "POST" | "PATCH", body: object) {
    setSaving(true);
    setError(null);
    setState("idle");
    try {
      const res = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (res.status === 401) {
        router.push("/admin/login");
        return false;
      }
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(apiErrorMessage(data.error));
        setState("error");
        return false;
      }
      setState("saved");
      router.refresh();
      return true;
    } catch {
      setError("Нет связи с сервером. Попробуйте ещё раз.");
      setState("error");
      return false;
    } finally {
      setSaving(false);
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const payload = { name: name.trim(), description: description.trim(), price: priceNumber, unit };
    const ok = isNew
      ? await send("/api/admin/services", "POST", payload)
      : await send(`/api/admin/services/${service.id}`, "PATCH", { type: "details", ...payload });

    if (ok && isNew) {
      setName("");
      setDescription("");
      setPrice("");
      setUnit("once");
    }
  }

  const inactive = service && !service.isActive;

  return (
    <form
      onSubmit={handleSubmit}
      className={`bg-card rounded-2xl shadow-sm p-5 md:p-6 flex flex-col gap-4 ${inactive ? "opacity-70" : ""}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-semibold">{isNew ? "Новая услуга" : service.name}</h2>
        {inactive && (
          <span className="rounded-full bg-black/5 px-3 py-1 text-xs font-medium text-black/60">
            Снята с предложения
          </span>
        )}
        {service?.isActive && (
          <span className="text-sm opacity-60">В брони: {formatServicePrice(service)}</span>
        )}
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="flex flex-col gap-1.5 sm:col-span-2">
          <label htmlFor={`name-${service?.id ?? "new"}`} className="text-sm font-medium">
            Название
          </label>
          <input
            id={`name-${service?.id ?? "new"}`}
            required
            maxLength={120}
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              setState("idle");
            }}
            placeholder="Например: Поздний выезд"
            className={fieldClass}
          />
        </div>

        <div className="flex flex-col gap-1.5">
          <label htmlFor={`price-${service?.id ?? "new"}`} className="text-sm font-medium">
            Цена, ₽
          </label>
          <input
            id={`price-${service?.id ?? "new"}`}
            type="number"
            min={0}
            step={100}
            required
            value={price}
            onChange={(e) => {
              setPrice(e.target.value);
              setState("idle");
            }}
            className={fieldClass}
          />
        </div>

        <div className="flex flex-col gap-1.5">
          <label htmlFor={`unit-${service?.id ?? "new"}`} className="text-sm font-medium">
            Как считать
          </label>
          <select
            id={`unit-${service?.id ?? "new"}`}
            value={unit}
            onChange={(e) => {
              setUnit(e.target.value as ServiceUnit);
              setState("idle");
            }}
            className={fieldClass}
          >
            {Object.entries(UNIT_LABELS).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-col gap-1.5 sm:col-span-2">
          <label htmlFor={`description-${service?.id ?? "new"}`} className="text-sm font-medium">
            Описание
          </label>
          <textarea
            id={`description-${service?.id ?? "new"}`}
            rows={2}
            maxLength={500}
            value={description}
            onChange={(e) => {
              setDescription(e.target.value);
              setState("idle");
            }}
            className={fieldClass}
          />
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <button
          type="submit"
          disabled={saving || !valid || !changed}
          className="rounded-xl bg-accent text-white px-5 py-2.5 text-sm font-medium hover:brightness-110 transition disabled:opacity-50"
        >
          {saving ? "Сохраняем…" : isNew ? "Добавить услугу" : "Сохранить"}
        </button>

        {service && (
          <button
            type="button"
            disabled={saving}
            onClick={() => send(`/api/admin/services/${service.id}`, "PATCH", { type: "active", isActive: !service.isActive })}
            className={secondaryButton}
          >
            {service.isActive ? "Убрать из списка" : "Вернуть в список"}
          </button>
        )}

        <p aria-live="polite" className="text-sm">
          {state === "saved" && <span className="opacity-60">Сохранено</span>}
          {state === "error" && <span className="text-red-600">{error}</span>}
        </p>
      </div>
    </form>
  );
}
