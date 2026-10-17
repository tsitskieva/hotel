import { siteConfig } from "@/config/site.config";
import type { DraftStep } from "@/lib/bookingDraft";

const STEP_ORDER = ["placement", "extras", "review"] as const satisfies readonly DraftStep[];

interface Props {
  step: DraftStep;
  /** Вернуться к уже пройденному шагу: остальные данные сохраняются */
  onGo: (step: DraftStep) => void;
}

/**
 * Ход заявки: размещение → дополнительно → проверка. Пройденные шаги — кнопки (возврат ничего не
 * сбрасывает), текущий и следующие — не нажимаются: вперёд ведёт только «Продолжить» с проверкой.
 * На телефоне полностью подписан только текущий шаг.
 */
export function FlowStepper({ step, onGo }: Props) {
  const { steps, stepOf } = siteConfig.booking.flow;
  const currentIndex = STEP_ORDER.indexOf(step);

  return (
    <nav aria-label="Шаги заявки">
      <p className="text-sm text-foreground/70 sm:hidden" aria-hidden>
        {stepOf({ current: currentIndex + 1, total: STEP_ORDER.length, name: steps[step] })}
      </p>
      <ol className="mt-3 flex items-center gap-2 sm:mt-0 sm:gap-3">
        {STEP_ORDER.map((id, index) => {
          const done = index < currentIndex;
          const current = index === currentIndex;

          const marker = (
            <span
              aria-hidden
              className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-sm font-semibold ${
                current ? "bg-accent text-white" : done ? "bg-accent-soft text-accent-deep" : "border border-black/15 text-foreground/55"
              }`}
            >
              {done ? "✓" : index + 1}
            </span>
          );
          const label = (
            <span className={`${current ? "" : "hidden sm:inline"} text-sm ${current ? "font-semibold" : done ? "" : "text-foreground/60"}`}>
              {steps[id]}
            </span>
          );

          return (
            <li
              key={id}
              aria-current={current ? "step" : undefined}
              className={`flex items-center gap-2 ${index > 0 ? "sm:flex-1" : ""} ${current ? "" : "max-sm:shrink-0"}`}
            >
              {index > 0 && <span aria-hidden className="hidden h-px flex-1 bg-black/12 sm:block" />}
              {done ? (
                <button
                  type="button"
                  onClick={() => onGo(id)}
                  className="flex items-center gap-2 rounded-lg hover:text-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                >
                  {marker}
                  {label}
                </button>
              ) : (
                <span className="flex items-center gap-2">
                  {marker}
                  {label}
                </span>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
