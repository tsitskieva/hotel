import { siteConfig } from "@/config/site.config";
import type { DraftStep } from "@/lib/bookingDraft";

const STEP_ORDER = ["placement", "extras", "review"] as const satisfies readonly DraftStep[];

interface Props {
  step: DraftStep;
  /** Названия шагов: без услуг второй шаг называется «Контакты» */
  labels: Record<DraftStep, string>;
  /** Вернуться к уже пройденному шагу: остальные данные сохраняются */
  onGo: (step: DraftStep) => void;
}

/**
 * Ход заявки. От 1080 px — три шага в линию: текущий залит акцентом, пройденный с галочкой и кнопкой (возврат ничего не
 * сбрасывает), будущий контурный и не нажимается: вперёд ведёт только главная кнопка шага с проверкой. Ниже 1080 px —
 * название шага, «Шаг 1 из 3» и три полоски.
 */
export function FlowStepper({ step, labels, onGo }: Props) {
  const { stepOf } = siteConfig.booking.flow;
  const currentIndex = STEP_ORDER.indexOf(step);

  return (
    <nav aria-label="Шаги заявки">
      <div className="min-[1080px]:hidden">
        <div className="flex items-baseline justify-between gap-3">
          <span className="text-[15px] font-bold">{labels[step]}</span>
          <span className="shrink-0 text-sm text-foreground/75">{stepOf({ current: currentIndex + 1, total: STEP_ORDER.length })}</span>
        </div>
        <div aria-hidden className="mt-2.5 flex gap-1.5">
          {STEP_ORDER.map((id, index) => (
            <span key={id} className={`h-1 flex-1 rounded ${index <= currentIndex ? "bg-accent-deep" : "bg-black/12"}`} />
          ))}
        </div>
      </div>

      <ol className="hidden items-center gap-4 min-[1080px]:flex">
        {STEP_ORDER.map((id, index) => {
          const done = index < currentIndex;
          const current = index === currentIndex;
          const last = index === STEP_ORDER.length - 1;

          const marker = (
            <span
              aria-hidden
              className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[15px] font-bold ${
                current ? "bg-accent-deep text-white" : done ? "bg-accent-soft text-accent-deep" : "border border-black/20 text-foreground/75"
              }`}
            >
              {done ? (
                <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M5 12.5l4.5 4.5L19 7.5" />
                </svg>
              ) : (
                index + 1
              )}
            </span>
          );
          const label = <span className={`whitespace-nowrap text-base ${current ? "font-bold" : "text-foreground/75"}`}>{labels[id]}</span>;

          return (
            <li key={id} aria-current={current ? "step" : undefined} className={`flex items-center gap-4 ${last ? "shrink-0" : "min-w-0 flex-1"}`}>
              {done ? (
                <button
                  type="button"
                  onClick={() => onGo(id)}
                  className="flex items-center gap-3 rounded-lg transition hover:opacity-80 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                >
                  {marker}
                  {label}
                </button>
              ) : (
                <span className="flex items-center gap-3">
                  {marker}
                  {label}
                </span>
              )}
              {!last && <span aria-hidden className="h-px min-w-6 flex-1 bg-black/12" />}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
