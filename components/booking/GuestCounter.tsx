"use client";

import { useBooking } from "@/components/booking/BookingProvider";

function StepperRow({
  label,
  value,
  min,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  onChange: (value: number) => void;
}) {
  return (
    <div className="flex items-center justify-between gap-3">
      <span className="text-sm">{label}</span>
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => onChange(Math.max(min, value - 1))}
          disabled={value <= min}
          className="w-7 h-7 rounded-full bg-accent-soft text-accent font-semibold leading-none
            hover:brightness-95 transition disabled:opacity-40 disabled:cursor-not-allowed"
          aria-label={`Уменьшить количество: ${label}`}
        >
          −
        </button>
        <span className="w-5 text-center text-sm font-medium tabular-nums">{value}</span>
        <button
          type="button"
          onClick={() => onChange(value + 1)}
          className="w-7 h-7 rounded-full bg-accent-soft text-accent font-semibold leading-none
            hover:brightness-95 transition"
          aria-label={`Увеличить количество: ${label}`}
        >
          +
        </button>
      </div>
    </div>
  );
}

/**
 * Гости в правой колонке. Значения те же, что в полосе дат — состояние одно,
 * два счётчика (взрослые/дети) вместо одного общего, чтобы синхронизация
 * с полосой была однозначной.
 *
 * Верхнего предела здесь нет намеренно: превышение вместимости показывается
 * предупреждением и блокирует отправку, а не тихо подменяет введённое число.
 */
export function GuestCounter() {
  const { adults, children, setAdults, setChildren } = useBooking();

  return (
    <div>
      <h3 className="font-sans! text-sm font-semibold">Гости</h3>
      <div className="mt-1.5 rounded-xl border border-black/10 px-3.5 py-2 space-y-1.5">
        <StepperRow label="Взрослые" value={adults} min={1} onChange={setAdults} />
        <StepperRow label="Дети" value={children} min={0} onChange={setChildren} />
      </div>
    </div>
  );
}
