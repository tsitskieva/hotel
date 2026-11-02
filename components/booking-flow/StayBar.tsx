"use client";

import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { siteConfig } from "@/config/site.config";
import { Button } from "@/components/ui/Button";
import { StayCalendar } from "@/components/booking/StayCalendar";
import { formatDateLong, formatDateRange, guestsLabel, nightsLabel } from "@/components/booking/formatting";
import { BottomSheet } from "@/components/booking-flow/BottomSheet";
import { outlineTone, primaryTone } from "@/components/booking-flow/buttonTones";
import { QuantityStepper } from "@/components/booking-flow/QuantityStepper";
import { PHONE_QUERY, useMediaQuery } from "@/components/booking-flow/useMediaQuery";
import { MAX_STAY_NIGHTS, addDay, bookingWindow } from "@/lib/availability";
import { MAX_GUESTS_OF_KIND, makeParty, type DraftStay, type Party } from "@/lib/bookingDraft";
import { nightsBetween } from "@/lib/pricing";
import type { StayCalendarRules } from "@/lib/stayCalendar";

export type StayPanelField = "dates" | "guests";

interface Props {
  stay: DraftStay;
  /** Какая половина строки открыла панель; панель одна на обе. Страница открывает её и сама: «Изменить» в сводке, причина кнопки */
  panel: StayPanelField | null;
  onPanelChange: (panel: StayPanelField | null) => void;
  onApply: (stay: DraftStay) => void;
  /** Гостей больше, чем вмещает самый большой номер */
  manyRooms: boolean;
}

const texts = siteConfig.booking.flow.search;
const guests = siteConfig.booking.guests;
const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** Клетка на компьютере и планшете: двух месяцев с меньшей нет ни на какой ширине, тогда месяц один */
const CELL = 44;
/** Кружок на телефоне; колонки там на всю ширину, на 320 px кружок уже: 41 px */
const PHONE_MAX_CELL = 46;
const MONTHS_GAP = 32;
/** Колонка «Кто едет» рядом с двумя месяцами */
const WHO_WIDTH = 290;

function CalendarIcon() {
  return (
    <svg aria-hidden viewBox="0 0 24 24" className="h-[22px] w-[22px] shrink-0 text-accent" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
      <rect x="3" y="5" width="18" height="16" rx="2" />
      <path d="M3 10h18M8 3v4M16 3v4" />
    </svg>
  );
}

function GuestsIcon() {
  return (
    <svg aria-hidden viewBox="0 0 24 24" className="h-[22px] w-[22px] shrink-0 text-accent" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="8" r="4" />
      <path d="M4 21c0-4 4-6 8-6s8 2 8 6" />
    </svg>
  );
}

function CloseIcon() {
  return (
    <svg aria-hidden viewBox="0 0 24 24" className="h-[22px] w-[22px]" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
      <path d="M6 6l12 12M18 6L6 18" />
    </svg>
  );
}

/**
 * Сколько месяцев и какой клетки помещается: панель сужается вместе с окном, число месяцев от окна не зависит. На телефоне
 * `box` — сама колонка календаря, иначе ряд панели: от числа месяцев зависит ширина колонки, её нельзя мерить саму по себе.
 */
function useCalendarFit(box: RefObject<HTMLDivElement | null>, phone: boolean) {
  const [fit, setFit] = useState({ months: 2 as 1 | 2, cell: CELL });

  useLayoutEffect(() => {
    const element = box.current;
    if (!element) return;
    const update = () => {
      if (phone) {
        setFit({ months: 2, cell: Math.min(PHONE_MAX_CELL, Math.floor(element.clientWidth / 7)) });
        return;
      }
      const style = getComputedStyle(element);
      // Ряд: календарь, промежуток, линия 1 px, промежуток, «Кто едет»
      const available = element.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight) - 2 * parseFloat(style.columnGap) - 1 - WHO_WIDTH;
      setFit({ months: available >= CELL * 14 + MONTHS_GAP ? 2 : 1, cell: CELL });
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => observer.disconnect();
  }, [box, phone]);

  return fit;
}

/** Правка в панели: копия применённых значений */
interface PanelDraft {
  checkIn: string | null;
  checkOut: string | null;
  party: Party;
}

function draftOf(stay: DraftStay): PanelDraft {
  return { checkIn: stay.checkIn, checkOut: stay.checkOut, party: stay.party ?? guests.defaultParty };
}

/** Содержимое панели: одно на панель и шторку, отличается порядком колонок и местом кнопки */
function StayPanel({
  draft,
  phone,
  titleId,
  onDraft,
  onFinish,
}: {
  draft: PanelDraft;
  phone: boolean;
  titleId: string;
  onDraft: (draft: PanelDraft) => void;
  onFinish: () => void;
}) {
  const { party } = draft;
  const dates = { checkIn: draft.checkIn, checkOut: draft.checkOut };
  const setParty = (next: Party) => onDraft({ ...draft, party: next });
  const fitBox = useRef<HTMLDivElement>(null);
  const { months, cell } = useCalendarFit(fitBox, phone);
  // Один месяц не растягивается на всю панель: остальное место отдаётся «Кто едет»
  const oneMonth = !phone && months === 1;

  const { notBefore, notAfter } = bookingWindow();
  const rules: StayCalendarRules = { notBefore, notAfter, maxNights: MAX_STAY_NIGHTS };
  const nights = dates.checkIn && dates.checkOut ? nightsBetween(dates.checkIn, dates.checkOut) : 0;
  const guestsText = guestsLabel(party.adults, party.children);

  const hint =
    dates.checkIn && dates.checkOut ? (
      <span className="text-foreground/75">
        {texts.hintDone({ checkInLabel: formatDateLong(dates.checkIn), checkOutLabel: formatDateLong(dates.checkOut), nightsLabel: nightsLabel(nights) })}
      </span>
    ) : dates.checkIn ? (
      <span className="text-accent-deep">{texts.hintCheckOut}</span>
    ) : (
      <span className="text-foreground/75">{texts.hintCheckIn}</span>
    );

  const summary =
    dates.checkIn && dates.checkOut
      ? `${formatDateRange(dates.checkIn, dates.checkOut)} · ${nightsLabel(nights)} · ${guestsText}`
      : dates.checkIn
        ? texts.onlyCheckInSummary
        : texts.noDatesSummary;

  const who = (
    <section aria-labelledby={`${titleId}-who`} className={phone ? "" : oneMonth ? "min-w-[240px] flex-1" : "w-[290px] shrink-0"}>
      <h3 id={`${titleId}-who`} className="booking-plain-heading text-[17px] font-bold">
        {texts.who}
      </h3>
      <div className="flex items-center justify-between gap-4 border-b border-black/8 py-3.5">
        <span className="text-base font-semibold">{texts.adults}</span>
        <QuantityStepper
          value={party.adults}
          groupLabel={texts.adults}
          decreaseLabel={`Уменьшить: ${texts.adults}`}
          increaseLabel={`Увеличить: ${texts.adults}`}
          canDecrease={party.adults > 1}
          blocked={party.adults >= MAX_GUESTS_OF_KIND}
          onDecrease={() => setParty({ ...party, adults: party.adults - 1 })}
          onIncrease={() => setParty({ ...party, adults: party.adults + 1 })}
        />
      </div>
      {guests.childrenAgeNote !== null && (
        <div className="flex items-center justify-between gap-4 border-b border-black/8 py-3.5">
          <span className="min-w-0">
            <span className="block text-base font-semibold">{texts.children}</span>
            <span className="block text-sm text-foreground/70">{guests.childrenAgeNote}</span>
          </span>
          <QuantityStepper
            value={party.children}
            groupLabel={texts.children}
            decreaseLabel={`Уменьшить: ${texts.children}`}
            increaseLabel={`Увеличить: ${texts.children}`}
            canDecrease={party.children > 0}
            blocked={party.children >= MAX_GUESTS_OF_KIND}
            onDecrease={() => setParty({ ...party, children: party.children - 1 })}
            onIncrease={() => setParty({ ...party, children: party.children + 1 })}
          />
        </div>
      )}
      <p className="mt-3 text-sm leading-snug text-foreground/75">{texts.groupHint}</p>
    </section>
  );

  const calendar = (
    <section aria-label={texts.dates} ref={phone ? fitBox : undefined} className={oneMonth ? "min-w-[308px] shrink basis-[448px]" : "min-w-0 flex-1"}>
      <StayCalendar
        rules={rules}
        months={months}
        cellSize={cell}
        checkIn={dates.checkIn}
        checkOut={dates.checkOut}
        onChange={(checkIn, checkOut) => onDraft({ ...draft, checkIn, checkOut })}
        panel={{ hint, stacked: phone }}
      />
    </section>
  );

  return (
    <>
      {phone ? (
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-4">
          <div className="flex flex-col gap-5">
            {who}
            {calendar}
          </div>
        </div>
      ) : (
        <div ref={fitBox} className="flex gap-6 p-5 lg:gap-8 lg:p-7">
          {calendar}
          <div aria-hidden className="w-px self-stretch bg-black/8" />
          {who}
        </div>
      )}
      <div className={`flex shrink-0 items-center justify-between gap-4 border-t border-black/8 max-[374px]:flex-col max-[374px]:items-stretch max-[374px]:gap-2 ${phone ? "px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3" : "px-5 py-4 lg:px-7"}`}>
        <p className="min-w-0 text-sm leading-snug">{summary}</p>
        <Button emphasis="strong" className={`shrink-0 ${primaryTone}`} onClick={onFinish}>
          {nights > 0 ? texts.showRooms : texts.done}
        </Button>
      </div>
    </>
  );
}

/**
 * Даты и гости заявки — одна карточка с двумя половинами и одна панель на обе: на компьютере и планшете выпадает под
 * строкой, на телефоне — шторка снизу. Открытая половина подсвечена рамкой. Правка живёт в локальной копии и уходит в
 * заявку при любом закрытии: наличие не запрашивается на каждый щелчок, а промежуточное значение счётчика не снимает
 * размещённых гостей. Применённые даты и гости правила размещения разбирают сами (lib/bookingDraft.ts).
 */
export function StayBar({ stay, panel, onPanelChange, onApply, manyRooms }: Props) {
  const titleId = useId();
  const phone = useMediaQuery(PHONE_QUERY);
  const reduced = useReducedMotion();
  const panelRef = useRef<HTMLDivElement>(null);
  const datesButton = useRef<HTMLButtonElement>(null);
  const guestsButton = useRef<HTMLButtonElement>(null);
  const hasDates = Boolean(stay.checkIn && stay.checkOut);
  const nights = stay.checkIn && stay.checkOut ? nightsBetween(stay.checkIn, stay.checkOut) : 0;
  const open = panel !== null;

  // Правка начинается с применённых значений при каждом открытии (панель открывает и страница). Подстройка в рендере:
  // при закрытии копия остаётся, пока панель доигрывает анимацию
  const [draft, setDraft] = useState(() => draftOf(stay));
  const [editing, setEditing] = useState(open);
  if (open !== editing) {
    setEditing(open);
    if (open) setDraft(draftOf(stay));
  }

  // Панель на компьютере: фокус внутрь, панель в кадр. Шторку ведёт нативный <dialog>
  useEffect(() => {
    if (!open || phone) return;
    panelRef.current?.focus({ preventScroll: true });
    panelRef.current?.scrollIntoView({ block: "nearest", behavior: reduced ? "instant" : "smooth" });
  }, [panel, open, phone, reduced]);

  // Esc и Tab — на документе, а не на панели: фокус мог оказаться снаружи (половина строки, кнопка, ставшая недоступной)
  useEffect(() => {
    if (!open || phone) return;
    function onKeyDown(event: globalThis.KeyboardEvent) {
      if (event.key === "Escape") {
        close();
        return;
      }
      if (event.key !== "Tab") return;
      const items = panelRef.current?.querySelectorAll<HTMLElement>(FOCUSABLE);
      if (!items || items.length === 0) return;
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement;
      if (!panelRef.current?.contains(active)) {
        event.preventDefault();
        first.focus();
      } else if (event.shiftKey && (active === first || active === panelRef.current)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && active === last) {
        event.preventDefault();
        first.focus();
      }
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  });

  function close() {
    // Закрыли, выбрав только заезд: выезд — на следующий день
    const checkOut = draft.checkIn && !draft.checkOut ? addDay(draft.checkIn) : draft.checkOut;
    const next: DraftStay = { checkIn: draft.checkIn, checkOut, party: makeParty(draft.party.adults, draft.party.children) ?? stay.party };
    const same =
      next.checkIn === stay.checkIn &&
      next.checkOut === stay.checkOut &&
      next.party?.adults === stay.party?.adults &&
      next.party?.children === stay.party?.children;
    if (!same) onApply(next);
    const field = panel;
    onPanelChange(null);
    // Шторка возвращает фокус сама; у панели — на половину, которая её открыла
    if (!phone) requestAnimationFrame(() => (field === "guests" ? guestsButton : datesButton).current?.focus());
  }

  const half = (field: StayPanelField, label: string, value: ReactNode, note: string, icon: ReactNode, ref: RefObject<HTMLButtonElement | null>) => (
    <button
      ref={ref}
      type="button"
      aria-haspopup="dialog"
      aria-expanded={panel === field}
      onClick={() => onPanelChange(field)}
      className={`flex min-h-[64px] min-w-0 flex-1 items-center gap-3.5 rounded-[14px] px-[18px] py-3 text-left transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${
        panel === field ? "bg-accent-soft/40 shadow-[inset_0_0_0_2px_var(--accent-deep)]" : "hover:bg-accent-soft/25"
      }`}
    >
      {icon}
      <span className="flex min-w-0 flex-col items-start">
        <span className="text-[13px] text-foreground/70">{label}</span>
        {value}
        <span className="text-[13px] text-foreground/70">{note}</span>
      </span>
    </button>
  );

  const panelContent = <StayPanel draft={draft} phone={phone} titleId={titleId} onDraft={setDraft} onFinish={close} />;

  return (
    // Слой снимается после закрытия панели: 180 мс её анимации она не должна уходить под шапку
    <section aria-label={texts.panelTitle} className={`relative ${open && !phone ? "z-[60]" : "z-0 [transition:z-index_0s_linear_180ms]"}`}>
      {/* Строка над затемнением: открытая половина не приглушена, а клик по другой половине переключает её, а не закрывает панель */}
      <div className="relative z-[1] flex flex-col gap-1 rounded-[18px] border border-black/8 bg-card p-1.5 shadow-[0_8px_24px_rgba(42,33,27,0.05)] md:flex-row md:items-center">
        {half(
          "dates",
          texts.dates,
          hasDates && stay.checkIn && stay.checkOut ? (
            <span className="text-[17px] font-bold leading-snug">{formatDateRange(stay.checkIn, stay.checkOut)}</span>
          ) : (
            <span className="text-[17px] font-bold leading-snug text-accent-deep">{texts.datesPlaceholder}</span>
          ),
          hasDates ? nightsLabel(nights) : texts.datesPlaceholderNote,
          <CalendarIcon />,
          datesButton
        )}
        <span aria-hidden className="mx-3.5 h-px bg-black/8 md:mx-0 md:my-3 md:h-auto md:w-px md:self-stretch" />
        {half(
          "guests",
          texts.guests,
          <span className="text-[17px] font-bold leading-snug">{stay.party ? guestsLabel(stay.party.adults, stay.party.children) : ""}</span>,
          manyRooms ? texts.guestsManyRooms : guests.childrenAgeNote === null ? texts.guestsNoteAdultsOnly : texts.guestsNote,
          <GuestsIcon />,
          guestsButton
        )}
        <div className="hidden shrink-0 pr-0.5 md:block">
          {hasDates ? (
            <Button variant="outline" emphasis="strong" className={outlineTone} onClick={() => onPanelChange("dates")}>
              {texts.change}
            </Button>
          ) : (
            <Button emphasis="strong" className={primaryTone} onClick={() => onPanelChange("dates")}>
              {texts.pick}
            </Button>
          )}
        </div>
      </div>

      {phone ? (
        <BottomSheet open={open} onClose={close} labelledBy={titleId} tall fallbackFocus={datesButton}>
          <div className="flex shrink-0 items-center justify-between px-4 pb-2">
            <h2 id={titleId} className="booking-plain-heading text-[17px] font-bold">
              {texts.panelTitle}
            </h2>
            <button
              type="button"
              aria-label={texts.close}
              onClick={close}
              className="-mr-2.5 flex h-11 w-11 items-center justify-center rounded-full hover:bg-black/5 focus-visible:outline-2 focus-visible:outline-accent"
            >
              <CloseIcon />
            </button>
          </div>
          {panelContent}
        </BottomSheet>
      ) : (
        <AnimatePresence>
          {open && (
            <motion.button
              key="backdrop"
              type="button"
              tabIndex={-1}
              aria-label={texts.close}
              onClick={close}
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: reduced ? 0.1 : 0.18 }}
              className="fixed inset-0 cursor-default bg-[rgba(42,33,27,0.18)]"
            />
          )}
          {open && (
            <motion.div
              key="panel"
              ref={panelRef}
              role="dialog"
              aria-modal="true"
              aria-label={texts.panelTitle}
              tabIndex={-1}
              initial={reduced ? { opacity: 0 } : { opacity: 0, y: 8 }}
              animate={reduced ? { opacity: 1 } : { opacity: 1, y: 0 }}
              exit={reduced ? { opacity: 0 } : { opacity: 0, y: 8 }}
              transition={{ duration: reduced ? 0.1 : 0.18, ease: "easeOut" }}
              className="absolute inset-x-0 top-[calc(100%+10px)] z-[1] scroll-mb-4 rounded-[20px] border border-black/8 bg-card shadow-[0_24px_60px_rgba(42,33,27,0.18)] outline-none"
            >
              {panelContent}
            </motion.div>
          )}
        </AnimatePresence>
      )}
    </section>
  );
}
