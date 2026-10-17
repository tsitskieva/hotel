"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { siteConfig } from "@/config/site.config";
import { Button } from "@/components/ui/Button";
import { formatDateRange, formatPrice, nightsLabel, roomsWord } from "@/components/booking/formatting";
import { partsLabel } from "@/components/booking-flow/flowTexts";
import type { DraftStay } from "@/lib/bookingDraft";
import type { DraftTotals } from "@/lib/bookingFlowTotals";

const texts = siteConfig.booking.flow.aside;

/** Что делает главная кнопка шага; `reason` — почему она сейчас недоступна */
export interface FlowAction {
  label: string;
  enabled: boolean;
  reason: ReactNode;
  /** Причина — реальный конфликт параметров: красным; иначе шаг просто не завершён */
  conflict?: boolean;
  onClick: () => void;
}

/** Сводка «Ваше бронирование»: даты, гости, проживание, услуги, итог. Общая для боковой колонки и листа */
export function SummaryBody({ stay, totals, titleId }: { stay: DraftStay; totals: DraftTotals; titleId?: string }) {
  const hasStay = Boolean(stay.checkIn && stay.checkOut);
  const extras = totals.rooms.flatMap((room) => room.services.map((entry) => ({ room, ...entry })));
  const multi = totals.rooms.length > 1;

  return (
    <div>
      <h2 id={titleId} className="text-xl font-semibold">
        {texts.title}
      </h2>

      {hasStay && stay.checkIn && stay.checkOut && (
        <div className="mt-3 text-sm">
          <p className="font-medium">{formatDateRange(stay.checkIn, stay.checkOut)}</p>
          <p className="text-foreground/65">
            {totals.nights > 0 && nightsLabel(totals.nights)}
            {stay.party && ` · ${partsLabel(stay.party.adults, stay.party.children)}`}
          </p>
        </div>
      )}

      {totals.rooms.length === 0 ? (
        <p className="mt-4 text-sm text-foreground/65">{texts.empty}</p>
      ) : (
        <>
          <h3 className="mt-5 text-sm font-semibold text-foreground/70">{texts.placement}</h3>
          <ul className="mt-2 flex flex-col gap-1.5">
            {totals.rooms.map((room) => (
              <li key={room.key} className="flex items-baseline justify-between gap-3 text-sm">
                <span className="min-w-0">{texts.roomLine({ index: room.index + 1, name: room.name })}</span>
                <span className="shrink-0 tabular-nums">{formatPrice(room.stayAmount)}</span>
              </li>
            ))}
          </ul>

          {extras.length > 0 && (
            <>
              <h3 className="mt-5 text-sm font-semibold text-foreground/70">{texts.extras}</h3>
              <ul className="mt-2 flex flex-col gap-1.5">
                {extras.map(({ room, service, line }) => (
                  <li key={`${room.key}-${service.id}`} className="flex items-baseline justify-between gap-3 text-sm">
                    <span className="min-w-0">
                      {service.name}
                      {multi && <span className="text-foreground/60"> · №{room.index + 1}</span>}
                    </span>
                    <span className="shrink-0 tabular-nums">{formatPrice(line.amount)}</span>
                  </li>
                ))}
              </ul>
            </>
          )}

          <div className="mt-5 flex items-baseline justify-between gap-3 border-t border-black/10 pt-4">
            <div>
              <p className="text-base font-semibold">{texts.total}</p>
              <p className="text-xs text-foreground/60">{texts.totalNote}</p>
            </div>
            <p className="text-2xl font-semibold tabular-nums">{formatPrice(totals.total)}</p>
          </div>
        </>
      )}
    </div>
  );
}

/** Главная кнопка шага с причиной недоступности текстом рядом: недоступная — aria-disabled, фокус остаётся */
export function ActionButton({ action, reasonId, className = "" }: { action: FlowAction; reasonId: string; className?: string }) {
  return (
    <div className={className}>
      <Button
        emphasis="strong"
        aria-disabled={!action.enabled}
        aria-describedby={!action.enabled && action.reason ? reasonId : undefined}
        className="w-full aria-disabled:cursor-not-allowed aria-disabled:opacity-60"
        onClick={() => action.enabled && action.onClick()}
      >
        {action.label} <span aria-hidden>→</span>
      </Button>
      {!action.enabled && action.reason && (
        <p id={reasonId} className={`mt-2 text-sm ${action.conflict ? "text-red-700" : "text-foreground/70"}`}>
          {action.reason}
        </p>
      )}
    </div>
  );
}

/** Боковая колонка на широком экране: прилипает под шапкой, пока основная колонка прокручивается */
export function DesktopSummary({ stay, totals, action }: { stay: DraftStay; totals: DraftTotals; action: FlowAction | null }) {
  return (
    <aside aria-labelledby="booking-summary-title" className="hidden lg:block">
      <div className="sticky top-[calc(var(--header-height)+16px)] rounded-2xl border border-black/8 bg-card p-6 shadow-sm">
        <SummaryBody stay={stay} totals={totals} titleId="booking-summary-title" />
        {action && <ActionButton action={action} reasonId="booking-desktop-reason" className="mt-5" />}
      </div>
    </aside>
  );
}

/**
 * Нижняя панель на телефоне и планшете: сумма (открывает лист с деталями) и главное действие.
 * Высоту сообщает странице через --bottom-bar-height: подвал и плавающие подсказки не заезжают под неё.
 */
export function MobileBar({
  totals,
  action,
  onOpenDetails,
}: {
  totals: DraftTotals;
  action: FlowAction | null;
  onOpenDetails: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const bar = ref.current;
    if (!bar) return;
    const root = document.documentElement;
    const update = () => root.style.setProperty("--bottom-bar-height", `${bar.offsetHeight}px`);
    update();
    const observer = new ResizeObserver(update);
    observer.observe(bar);
    return () => {
      observer.disconnect();
      root.style.removeProperty("--bottom-bar-height");
    };
  }, []);

  return (
    <div
      ref={ref}
      className="fixed inset-x-0 bottom-0 z-30 border-t border-black/10 bg-card/95 px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3 shadow-[0_-4px_16px_rgba(0,0,0,0.06)] backdrop-blur lg:hidden"
    >
      {action && !action.enabled && action.reason && (
        <p id="booking-mobile-reason" className={`mb-2 line-clamp-2 text-xs ${action.conflict ? "text-red-700" : "text-foreground/70"}`}>
          {action.reason}
        </p>
      )}
      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={onOpenDetails}
          aria-haspopup="dialog"
          className="min-w-0 flex-1 rounded-lg text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        >
          <span className="block text-lg font-semibold leading-tight tabular-nums">{totals.rooms.length > 0 ? formatPrice(totals.total) : "—"}</span>
          <span className="block text-xs text-foreground/65">
            {texts.totalNote} · <span className="text-accent-deep underline underline-offset-2">{texts.details}</span>
          </span>
        </button>
        {action && (
          <Button
            emphasis="strong"
            aria-disabled={!action.enabled}
            aria-describedby={!action.enabled && action.reason ? "booking-mobile-reason" : undefined}
            className="shrink-0 aria-disabled:cursor-not-allowed aria-disabled:opacity-60"
            onClick={() => action.enabled && action.onClick()}
          >
            {action.label} <span aria-hidden>→</span>
          </Button>
        )}
      </div>
    </div>
  );
}

/** Лист с деталями суммы: единственный модальный элемент страницы; Esc и «Закрыть» возвращают фокус */
export function SummarySheet({ open, stay, totals, onClose }: { open: boolean; stay: DraftStay; totals: DraftTotals; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      aria-labelledby="booking-sheet-title"
      onClose={onClose}
      onClick={(event) => event.target === event.currentTarget && onClose()}
      className="m-0 mt-auto max-h-[85dvh] w-full max-w-none overflow-y-auto rounded-t-2xl bg-card p-0 text-foreground backdrop:bg-black/40 lg:hidden"
    >
      <div className="p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))]">
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0 flex-1">
            <SummaryBody stay={stay} totals={totals} titleId="booking-sheet-title" />
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={texts.close}
            className="-mr-2 -mt-2 flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-2xl leading-none text-foreground/70 hover:bg-black/5 focus-visible:outline-2 focus-visible:outline-accent"
          >
            <span aria-hidden>×</span>
          </button>
        </div>
      </div>
    </dialog>
  );
}

/**
 * Липкая плашка выбора на шаге «Размещение» (от lg; на телефоне и планшете — нижняя панель): «Выбрано:
 * 2 номера · 17 800 ₽» и «Продолжить». Даты и гостей не дублирует; состав раскрывается по нажатию.
 * Причина недоступности «Продолжить» — коротко рядом с кнопкой, подробности стоят у своего блока.
 */
export function SelectionBar({ totals, action }: { totals: DraftTotals; action: FlowAction }) {
  const [expanded, setExpanded] = useState(false);
  const bar = siteConfig.booking.flow.placement.bar;
  const groups = totals.rooms.reduce<{ roomId: string; name: string; count: number }[]>((list, room) => {
    const existing = list.find((entry) => entry.roomId === room.roomId);
    if (existing) existing.count += 1;
    else list.push({ roomId: room.roomId, name: room.name, count: 1 });
    return list;
  }, []);
  const count = totals.rooms.length;
  const detailsId = "booking-selection-details";

  return (
    <div className="sticky top-[calc(var(--header-height)+8px)] z-20 mt-6 hidden lg:block">
      <div className="rounded-2xl border border-black/10 bg-card/95 px-5 py-3 shadow-md backdrop-blur">
        <div className="flex items-center justify-between gap-6">
          {count === 0 ? (
            <p className="text-base font-medium text-foreground/75">{bar.none}</p>
          ) : (
            <button
              type="button"
              aria-expanded={expanded}
              aria-controls={detailsId}
              onClick={() => setExpanded((value) => !value)}
              className="flex min-w-0 items-baseline gap-3 rounded-lg text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            >
              <span className="text-base font-semibold tabular-nums">
                {bar.selected({ roomsLabel: `${count} ${roomsWord(count)}`, priceLabel: formatPrice(totals.total) })}
              </span>
              <span className="text-xs text-foreground/65">{bar.priceNote}</span>
              <span aria-hidden className="text-xs text-accent-deep">
                {expanded ? "▲" : "▼"}
              </span>
              <span className="sr-only">{bar.toggle}</span>
            </button>
          )}
          <div className="flex shrink-0 items-center gap-4">
            {!action.enabled && action.reason && (
              <p id="booking-bar-reason" className={`max-w-[22rem] text-right text-sm ${action.conflict ? "text-red-700" : "text-foreground/70"}`}>
                {action.reason}
              </p>
            )}
            <Button
              emphasis="strong"
              aria-disabled={!action.enabled}
              aria-describedby={!action.enabled && action.reason ? "booking-bar-reason" : undefined}
              className="aria-disabled:cursor-not-allowed aria-disabled:opacity-60"
              onClick={() => action.enabled && action.onClick()}
            >
              {action.label} <span aria-hidden>→</span>
            </Button>
          </div>
        </div>
        {expanded && count > 0 && (
          <ul id={detailsId} className="mt-3 flex flex-col gap-1 border-t border-black/8 pt-3 text-sm">
            {groups.map((group) => (
              <li key={group.roomId}>{bar.line({ name: group.name, count: group.count })}</li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
