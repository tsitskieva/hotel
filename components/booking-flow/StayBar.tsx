"use client";

import { useId, useLayoutEffect, useRef, useState } from "react";
import { siteConfig } from "@/config/site.config";
import { StayCalendar } from "@/components/booking/StayCalendar";
import { formatDateRange, guestsLabelFull, nightsLabel } from "@/components/booking/formatting";
import { QuantityStepper } from "@/components/booking-flow/QuantityStepper";
import { MAX_STAY_NIGHTS, bookingWindow } from "@/lib/availability";
import { MAX_GUESTS_OF_KIND, makeParty, type DraftStay } from "@/lib/bookingDraft";
import { nightsBetween } from "@/lib/pricing";
import type { StayCalendarRules } from "@/lib/stayCalendar";

/** Клетка календаря по умолчанию и то, что в колонке занимает не клетки: поля и рамка карточки */
const DEFAULT_CELL = 42;
const CARD_CHROME = 34;

/**
 * Правка во временной копии: даты и счётчики гостей. Счётчики стартуют с 0, пока состав не
 * выбран, — «0 взрослых» не превращается в 1, а правка одних дат состав не создаёт.
 */
interface StayEdit {
  checkIn: string | null;
  checkOut: string | null;
  adults: number;
  children: number;
}

function editOf(stay: DraftStay): StayEdit {
  return { checkIn: stay.checkIn, checkOut: stay.checkOut, adults: stay.party?.adults ?? 0, children: stay.party?.children ?? 0 };
}

interface Props {
  stay: DraftStay;
  onApply: (stay: DraftStay) => void;
  /** Раскрыть правку при первом показе — страница открыта без дат. Фокус не переносится */
  initiallyOpen?: boolean;
}

/**
 * Даты и гости заявки одной строкой и их правка. Правка живёт во временной копии и доходит
 * до заявки только по «Применить»: пока гость листает календарь, наличие не перезапрашивается
 * и выбор номеров не дёргается. Применённые даты и гости ничего не переписывают в номерах —
 * то, что перестало подходить, страница помечает сама (lib/bookingDraft.ts).
 */
export function StayBar({ stay, onApply, initiallyOpen = false }: Props) {
  const texts = siteConfig.booking.flow.stay;
  const panelId = useId();
  const [open, setOpen] = useState(initiallyOpen);
  const [edit, setEdit] = useState<StayEdit>(() => editOf(stay));
  const [showError, setShowError] = useState(false);
  const [showGuestsError, setShowGuestsError] = useState(false);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const calendarRef = useRef<HTMLDivElement>(null);
  const [cell, setCell] = useState(DEFAULT_CELL);

  // На узком телефоне 7 клеток по 42 px не помещаются в колонку: клетка сужается по ширине места
  useLayoutEffect(() => {
    const box = calendarRef.current;
    if (!open || !box) return;
    const update = () => setCell(Math.min(DEFAULT_CELL, Math.floor((box.clientWidth - CARD_CHROME) / 7)));
    update();
    const observer = new ResizeObserver(update);
    observer.observe(box);
    return () => observer.disconnect();
  }, [open]);

  const nights = stay.checkIn && stay.checkOut ? nightsBetween(stay.checkIn, stay.checkOut) : 0;

  function openEditor() {
    setEdit(editOf(stay));
    setShowError(false);
    setShowGuestsError(false);
    setOpen(true);
  }

  function close() {
    setOpen(false);
    // Фокус возвращается на кнопку, с которой начали, — иначе он остаётся на исчезнувшем элементе
    requestAnimationFrame(() => toggleRef.current?.focus());
  }

  function apply() {
    if (!edit.checkIn || !edit.checkOut) {
      setShowError(true);
      return;
    }
    // Дети без взрослого состава не образуют; пустой выбор (0 и 0) — состав не выбран, и это нормально
    if (edit.adults < 1 && edit.children > 0) {
      setShowGuestsError(true);
      return;
    }
    onApply({ checkIn: edit.checkIn, checkOut: edit.checkOut, party: makeParty(edit.adults, edit.children) });
    close();
  }

  const { notBefore, notAfter } = bookingWindow();
  const rules: StayCalendarRules = { notBefore, notAfter, maxNights: MAX_STAY_NIGHTS };

  return (
    <section
      aria-label="Параметры проживания"
      className="rounded-2xl border border-black/8 bg-card"
      onKeyDown={(event) => {
        if (event.key === "Escape" && open) {
          event.stopPropagation();
          close();
        }
      }}
    >
      <div className="flex flex-col gap-4 p-5 md:flex-row md:items-center md:gap-8 md:px-7">
        <div className="grid flex-1 grid-cols-1 gap-4 sm:grid-cols-2 sm:gap-8">
          <div className="min-w-0">
            <p className="text-xs text-foreground/65">{texts.datesLabel}</p>
            <p className="mt-0.5 text-lg font-semibold leading-snug">
              {stay.checkIn && stay.checkOut ? formatDateRange(stay.checkIn, stay.checkOut) : texts.noDates}
            </p>
            {nights > 0 && <p className="text-sm text-foreground/65">{texts.nights({ nightsLabel: nightsLabel(nights) })}</p>}
          </div>
          <div className="min-w-0">
            <p className="text-xs text-foreground/65">{texts.guestsLabel}</p>
            <p className="mt-0.5 text-lg font-semibold leading-snug">{stay.party ? guestsLabelFull(stay.party.adults, stay.party.children) : texts.noGuests}</p>
          </div>
        </div>
        <button
          ref={toggleRef}
          type="button"
          aria-expanded={open}
          aria-controls={panelId}
          onClick={() => (open ? close() : openEditor())}
          className="inline-flex min-h-11 items-center justify-center rounded-xl border border-accent/40 px-5 text-sm font-medium
            text-accent transition hover:bg-accent-soft/60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        >
          {texts.edit}
        </button>
      </div>

      {open && (
        <div id={panelId} className="border-t border-black/8 p-5 md:px-7 md:pb-7">
          <div ref={calendarRef}>
          <StayCalendar
            rules={rules}
            cellSize={cell < DEFAULT_CELL ? cell : undefined}
            checkIn={edit.checkIn}
            checkOut={edit.checkOut}
            onChange={(checkIn, checkOut) => {
              setEdit((current) => ({ ...current, checkIn, checkOut }));
              if (checkIn && checkOut) setShowError(false);
            }}
            cardClassName="border border-black/10 bg-background"
          />
          </div>

          <div className="mt-5 grid gap-5 sm:grid-cols-2">
            {(["adults", "children"] as const).map((kind) => {
              const label = texts[kind];
              return (
                <div key={kind} className="flex items-center justify-between gap-4 rounded-xl bg-background px-4 py-3">
                  <span className="text-sm font-medium">{label}</span>
                  <QuantityStepper
                    value={edit[kind]}
                    groupLabel={label}
                    decreaseLabel={`Уменьшить: ${label}`}
                    increaseLabel={`Увеличить: ${label}`}
                    canDecrease={edit[kind] > 0}
                    blocked={edit[kind] >= MAX_GUESTS_OF_KIND}
                    onDecrease={() => {
                      setShowGuestsError(false);
                      setEdit((current) => ({ ...current, [kind]: Math.max(0, current[kind] - 1) }));
                    }}
                    onIncrease={() => {
                      setShowGuestsError(false);
                      setEdit((current) => ({ ...current, [kind]: Math.min(MAX_GUESTS_OF_KIND, current[kind] + 1) }));
                    }}
                  />
                </div>
              );
            })}
          </div>

          {showError && (
            <p role="alert" className="mt-4 text-sm text-red-600">
              {texts.needBothDates}
            </p>
          )}
          {showGuestsError && (
            <p role="alert" className="mt-4 text-sm text-red-600">
              {texts.needGuests}
            </p>
          )}

          <div className="mt-5 flex flex-wrap gap-3">
            <button
              type="button"
              onClick={apply}
              className="inline-flex min-h-11 items-center justify-center rounded-xl bg-accent px-6 text-sm font-semibold text-white
                transition hover:brightness-110 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            >
              {texts.apply}
            </button>
            <button
              type="button"
              onClick={close}
              className="inline-flex min-h-11 items-center justify-center rounded-xl border border-accent/40 px-6 text-sm font-medium text-accent
                transition hover:bg-accent-soft/60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            >
              {texts.cancel}
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
