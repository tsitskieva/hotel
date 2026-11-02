"use client";

import { useEffect, useId, useRef, type ReactNode } from "react";
import { siteConfig } from "@/config/site.config";
import { Button } from "@/components/ui/Button";
import { formatDateRange, formatPrice, guestsLabel, nightsLabel, roomsWord } from "@/components/booking/formatting";
import { BottomSheet } from "@/components/booking-flow/BottomSheet";
import { primaryTone } from "@/components/booking-flow/buttonTones";
import { guestsShort, serviceLineDetail } from "@/components/booking-flow/flowTexts";
import { CheckIcon } from "@/components/rooms-catalog/CatalogIcons";
import type { DraftStay } from "@/lib/bookingDraft";
import { serviceSummaryLines, type DraftTotals } from "@/lib/bookingFlowTotals";
import type { BookingMode } from "@/lib/bookingMode";

const texts = siteConfig.booking.flow.aside;

/** Главная кнопка шага; `reason` — почему продолжить пока нельзя. Недоступная приглушена, но нажимается и ведёт к причине */
export interface FlowAction {
  label: string;
  enabled: boolean;
  reason: ReactNode;
  /** Гость уже нажимал: причина выделена */
  stressed?: boolean;
  onClick: () => void;
  onBlocked?: () => void;
}

function runAction(action: FlowAction) {
  if (action.enabled) action.onClick();
  else action.onBlocked?.();
}

interface BodyProps {
  stay: DraftStay;
  totals: DraftTotals;
  titleId?: string;
  /** Заголовок проблемы шага 1 — тот же, что в плашке расселения */
  problem?: string | null;
  bookingMode: BookingMode;
  /** Открыть панель дат и гостей на шаге 1 */
  onEdit: () => void;
  action?: FlowAction | null;
  reasonId: string;
}

/** Строки услуг: «Ваша заявка» и шаг проверки показывают их одинаково. Одна строка на услугу, сумма — из строк расчёта */
export function ServiceLines({ totals }: { totals: DraftTotals }) {
  return (
    <ul className="flex flex-col divide-y divide-black/8">
      {serviceSummaryLines(totals).map((line) => {
        const detail = serviceLineDetail(line, totals.nights, totals.rooms.length);
        return (
          <li key={line.service.id} className="py-3">
            <div className="flex items-baseline justify-between gap-3 text-[15px]">
              <span className="min-w-0 break-words">{line.service.name}</span>
              <span className="shrink-0 tabular-nums">{line.amount > 0 ? formatPrice(line.amount) : texts.free}</span>
            </div>
            {detail && <p className="mt-0.5 text-[13px] leading-snug text-foreground/75">{detail}</p>}
          </li>
        );
      })}
    </ul>
  );
}

/** «Ваша заявка»: даты, номера с тем, кто в них живёт, услуги, итог, кнопка и гарантии. Одна для боковой колонки и шторки */
function SummaryBody({ stay, totals, titleId, problem, bookingMode, onEdit, action, reasonId }: BodyProps) {
  const hasStay = Boolean(stay.checkIn && stay.checkOut);
  const hasServices = totals.rooms.some((room) => room.services.length > 0);
  const assurance = [texts.assurance.noPayment, ...(bookingMode === "pending" ? [texts.assurance.held] : []), texts.assurance.direct];

  return (
    <div>
      <h2 id={titleId} className="text-[22px] font-semibold leading-tight">
        {texts.title}
      </h2>

      <div className="mt-4 flex items-start justify-between gap-3 border-b border-black/8 pb-4">
        <div className="min-w-0 text-[15px]">
          <p className="font-semibold">{stay.checkIn && stay.checkOut ? formatDateRange(stay.checkIn, stay.checkOut) : texts.noDates}</p>
          <p className="text-sm text-foreground/75">{[hasStay ? nightsLabel(totals.nights) : null, stay.party ? guestsLabel(stay.party.adults, stay.party.children) : null].filter(Boolean).join(" · ")}</p>
        </div>
        <button
          type="button"
          onClick={onEdit}
          className="min-h-11 shrink-0 rounded-lg text-[15px] font-semibold text-accent-deep underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        >
          {texts.edit}
        </button>
      </div>

      {totals.rooms.length === 0 ? (
        <p className="mt-4 text-[15px] text-foreground/75">{texts.empty}</p>
      ) : (
        <>
          <ul className="flex flex-col divide-y divide-black/8">
            {totals.rooms.map((room) => (
              <li key={room.key} className="py-3">
                <div className="flex items-baseline justify-between gap-3 text-[15px]">
                  <span className="min-w-0 break-words font-medium">{texts.roomLine({ index: room.index + 1, name: room.name })}</span>
                  {hasStay && <span className="shrink-0 tabular-nums">{formatPrice(room.stayAmount)}</span>}
                </div>
                <p className={`mt-0.5 text-sm ${room.adults < 1 ? "booking-amber-text font-semibold" : "text-foreground/75"}`}>
                  {room.guests > 0 ? guestsShort(room.adults, room.children) : texts.noGuestsInRoom}
                </p>
              </li>
            ))}
          </ul>

          {problem && <p className="booking-banner mt-1 rounded-xl px-3.5 py-2.5 text-sm font-semibold leading-snug">{problem}</p>}

          {hasServices && (
            <div className="mt-1 border-t border-black/8">
              <ServiceLines totals={totals} />
            </div>
          )}

          <div className="mt-2 flex items-baseline justify-between gap-3 border-t border-black/10 pt-4">
            <div>
              <p className="text-base font-semibold">{texts.total}</p>
              <p className="text-[13px] text-foreground/75">{texts.totalNote}</p>
            </div>
            <p className="text-[28px] font-bold leading-none tabular-nums">{hasStay ? formatPrice(totals.total) : "—"}</p>
          </div>
        </>
      )}

      {action && (
        <div className="mt-4">
          <Button
            emphasis="strong"
            aria-disabled={!action.enabled}
            aria-describedby={!action.enabled && action.reason ? reasonId : undefined}
            className={`w-full aria-disabled:opacity-45 ${primaryTone}`}
            onClick={() => runAction(action)}
          >
            {action.label} <span aria-hidden>→</span>
          </Button>
          {!action.enabled && action.reason && (
            <p id={reasonId} className={`mt-2.5 text-center text-sm leading-snug ${action.stressed ? "booking-amber-text font-semibold" : "text-foreground/75"}`}>
              {action.reason}
            </p>
          )}
        </div>
      )}

      <ul className="mt-4 flex flex-col gap-1.5 border-t border-black/8 pt-4 text-sm text-foreground/80">
        {assurance.map((item) => (
          <li key={item} className="flex items-start gap-2">
            <CheckIcon className="mt-0.5 h-4 w-4 shrink-0 text-accent-deep" />
            <span>{item}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Боковая колонка от 1080 px: прилипает под шапкой, пока основная колонка прокручивается */
export function DesktopSummary(props: Omit<BodyProps, "titleId" | "reasonId">) {
  return (
    <aside aria-labelledby="booking-summary-title" className="sticky top-[calc(var(--header-height)+16px)] hidden self-start min-[1080px]:block">
      {/* Сводка выше окна (5 номеров с услугами) прокручивается сама: кнопка не должна уезжать за край */}
      <div className="max-h-[calc(100dvh-var(--header-height)-32px)] overflow-y-auto overscroll-contain rounded-[20px] border border-black/8 bg-card p-6 shadow-[0_12px_32px_rgba(42,33,27,0.06)]">
        <SummaryBody {...props} titleId="booking-summary-title" reasonId="booking-desktop-reason" />
      </div>
    </aside>
  );
}

/**
 * Нижняя панель на телефоне и планшете: причина, состав заявки (открывает шторку с деталями), итог и главная кнопка.
 * Высоту сообщает странице через --bottom-bar-height: подвал и плавающие подсказки не заезжают под неё.
 */
export function MobileBar({
  stay,
  totals,
  action,
  reasonInBanner,
  onOpenDetails,
}: {
  stay: DraftStay;
  totals: DraftTotals;
  action: FlowAction | null;
  /** Ту же причину уже называет закреплённая плашка: второй раз на узком экране ей нет места */
  reasonInBanner: boolean;
  onOpenDetails: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const hasStay = Boolean(stay.checkIn && stay.checkOut);
  const count = totals.rooms.length;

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

  const rooms = count > 0 ? [`${count} ${roomsWord(count)}`, hasStay ? nightsLabel(totals.nights) : null, texts.details].filter(Boolean).join(" · ") : texts.noRoom;

  return (
    <div
      ref={ref}
      className="fixed inset-x-0 bottom-0 z-30 border-t border-black/10 bg-card px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-2.5 shadow-[0_-4px_16px_rgba(0,0,0,0.06)] min-[1080px]:hidden"
    >
      {action && !action.enabled && action.reason && !reasonInBanner && (
        <p id="booking-mobile-reason" className={`mb-2 line-clamp-2 text-[13px] leading-snug ${action.stressed ? "booking-amber-text font-semibold" : "text-foreground/75"}`}>
          {action.reason}
        </p>
      )}
      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={onOpenDetails}
          aria-haspopup="dialog"
          className="flex min-h-11 min-w-0 flex-1 flex-col justify-center rounded-lg text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        >
          <span className="flex items-center gap-1 text-[13px] leading-tight text-foreground/75">
            <span className="min-w-0">{rooms}</span>
            {count > 0 && (
              <svg aria-hidden viewBox="0 0 24 24" className="h-3.5 w-3.5 shrink-0" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M6 15l6-6 6 6" />
              </svg>
            )}
          </span>
          <span className="mt-0.5 block text-[21px] font-bold leading-tight tabular-nums">{count > 0 && hasStay ? formatPrice(totals.total) : "—"}</span>
        </button>
        {action && (
          <Button
            emphasis="strong"
            aria-disabled={!action.enabled}
            aria-describedby={!action.enabled && action.reason && !reasonInBanner ? "booking-mobile-reason" : undefined}
            className={`max-w-[46%] shrink-0 px-4 text-sm leading-tight aria-disabled:opacity-45 sm:max-w-[58%] sm:px-5 sm:text-base ${primaryTone}`}
            onClick={() => runAction(action)}
          >
            {action.label}
          </Button>
        )}
      </div>
    </div>
  );
}

/** «Ваша заявка» шторкой снизу: на телефоне и планшете */
export function SummarySheet({ open, onClose, onClosed, ...body }: Omit<BodyProps, "titleId" | "reasonId"> & { open: boolean; onClose: () => void; onClosed: () => void }) {
  const titleId = useId();
  return (
    <BottomSheet open={open} onClose={onClose} onClosed={onClosed} labelledBy={titleId}>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pb-[max(1.25rem,env(safe-area-inset-bottom))]">
        <div className="relative">
          <button
            type="button"
            onClick={onClose}
            aria-label={texts.close}
            className="absolute -right-2.5 -top-2 flex h-11 w-11 items-center justify-center rounded-full text-foreground/75 hover:bg-black/5 focus-visible:outline-2 focus-visible:outline-accent"
          >
            <svg aria-hidden viewBox="0 0 24 24" className="h-[22px] w-[22px]" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
          <SummaryBody {...body} titleId={titleId} reasonId="booking-sheet-reason" />
        </div>
      </div>
    </BottomSheet>
  );
}
