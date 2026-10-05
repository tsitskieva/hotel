import type { ReactNode } from "react";

interface Props {
  value: number;
  /** Подпись группы для скринридера: «Количество номеров «Стандарт»» */
  groupLabel: string;
  decreaseLabel: string;
  increaseLabel: string;
  canDecrease: boolean;
  /**
   * Причина, по которой «+» заблокирован; `null` — можно. Сама причина выводится рядом с
   * счётчиком вызывающей стороной (`reasonId` — её элемент): заблокированный «+» без причины
   * на этой странице не бывает.
   */
  blocked: boolean;
  reasonId?: string;
  onDecrease: () => void;
  onIncrease: () => void;
  /** Подпись значения рядом со счётчиком, если нужна (например, «Взрослые») */
  children?: ReactNode;
}

const buttonClass =
  "inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-accent-soft text-xl font-semibold " +
  "leading-none text-accent transition hover:brightness-95 focus-visible:outline-2 focus-visible:outline-offset-2 " +
  "focus-visible:outline-accent aria-disabled:cursor-not-allowed aria-disabled:opacity-45 aria-disabled:hover:brightness-100";

/**
 * «− 0 +». Недоступное действие — `aria-disabled`, а не `disabled`: кнопка остаётся в порядке
 * табуляции, и скринридер, дойдя до заблокированного «+», читает причину (`aria-describedby`).
 */
export function QuantityStepper({
  value,
  groupLabel,
  decreaseLabel,
  increaseLabel,
  canDecrease,
  blocked,
  reasonId,
  onDecrease,
  onIncrease,
  children,
}: Props) {
  return (
    <div role="group" aria-label={groupLabel} className="flex items-center gap-3">
      <button
        type="button"
        aria-label={decreaseLabel}
        aria-disabled={!canDecrease}
        onClick={() => canDecrease && onDecrease()}
        className={buttonClass}
      >
        <span aria-hidden>−</span>
      </button>
      <span className="min-w-8 text-center text-lg font-semibold tabular-nums" aria-live="polite">
        {value}
      </span>
      <button
        type="button"
        aria-label={increaseLabel}
        aria-disabled={blocked}
        aria-describedby={blocked ? reasonId : undefined}
        onClick={() => !blocked && onIncrease()}
        className={buttonClass}
      >
        <span aria-hidden>+</span>
      </button>
      {children}
    </div>
  );
}
