import { Button } from "@/components/ui/Button";
import { requestHoldExpired } from "@/lib/roomHold";
import type { GuestStatusView } from "@/lib/guestStatus";
import type { BookingStatus } from "@/types";

/**
 * Первое, что гость видит на странице своей заявки: что с ней происходит и что дальше.
 *
 * Тон панели говорит то же, что и текст, а не вместо него: цветом здесь ничего не
 * сообщается сверх написанного словами — на цвет нельзя опереться ни при дальтонизме,
 * ни в экранном дикторе.
 */

type Tone = "wait" | "good" | "attention" | "closed";

const TONE_STYLES: Record<Tone, string> = {
  wait: "bg-accent-soft/60",
  good: "bg-accent-soft",
  // Тот же тон, которым админка показывает истёкший срок удержания
  attention: "bg-amber-50 border border-amber-300",
  closed: "bg-black/[0.04] border border-black/10",
};

function toneOf(status: BookingStatus, holdUntil: string | null): Tone {
  switch (status) {
    case "pending":
      return requestHoldExpired({ status, holdUntil }) ? "attention" : "wait";
    case "confirmed":
    case "checked_in":
      return "good";
    default:
      return "closed";
  }
}

export function StatusPanel({
  status,
  holdUntil,
  view,
}: {
  status: BookingStatus;
  holdUntil: string | null;
  view: GuestStatusView;
}) {
  const tone = toneOf(status, holdUntil);

  return (
    <section className={`rounded-2xl px-5 py-6 md:px-8 md:py-8 ${TONE_STYLES[tone]}`}>
      <h1 className="text-2xl md:text-3xl font-semibold leading-tight">{view.heading}</h1>
      <p className="mt-3 text-base md:text-lg leading-relaxed">{view.body}</p>
      {view.submitted && <p className="mt-4 text-sm opacity-65">{view.submitted}</p>}
      {view.action && (
        <Button href={view.action.href} className="mt-5 w-full sm:w-auto">
          {view.action.label}
        </Button>
      )}
    </section>
  );
}
