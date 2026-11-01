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
  /** Та же причина подсказкой при наведении */
  blockedTitle?: string;
  onDecrease: () => void;
  onIncrease: () => void;
  /** Подпись значения рядом со счётчиком, если нужна (например, «Взрослые») */
  children?: ReactNode;
}

const buttonClass =
  "inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-accent-deep/35 bg-card text-xl font-semibold " +
  "leading-none text-accent-deep transition hover:bg-accent-soft/60 focus-visible:outline-2 focus-visible:outline-offset-2 " +
  "focus-visible:outline-accent aria-disabled:cursor-not-allowed aria-disabled:border-black/10 aria-disabled:bg-black/[0.03] aria-disabled:text-foreground/45 aria-disabled:hover:bg-black/[0.03]";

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
  blockedTitle,
  onDecrease,
  onIncrease,
  children,
}: Props) {
  return (
    <div role="group" aria-label={groupLabel} className="flex items-center gap-2.5">
      <button
        type="button"
        aria-label={decreaseLabel}
        aria-disabled={!canDecrease}
        onClick={() => canDecrease && onDecrease()}
        className={buttonClass}
      >
        <span aria-hidden>−</span>
      </button>
      <span className="min-w-6 text-center text-lg font-semibold tabular-nums" aria-live="polite">
        {value}
      </span>
      <button
        type="button"
        aria-label={increaseLabel}
        aria-disabled={blocked}
        aria-describedby={blocked ? reasonId : undefined}
        title={blocked ? blockedTitle : undefined}
        onClick={() => !blocked && onIncrease()}
        className={buttonClass}
      >
        <span aria-hidden>+</span>
      </button>
      {children}
    </div>
  );
}
