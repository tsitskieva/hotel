"use client";

import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { siteConfig } from "@/config/site.config";
import { Button } from "@/components/ui/Button";
import { StayCalendar } from "@/components/booking/StayCalendar";
import { guestsProblem, validateCompletedRange } from "@/components/booking/searchValidation";
import { FieldProblem } from "@/components/ui/FieldProblem";
import { formatDateRange, nightsLabel } from "@/components/booking/formatting";
import { QuantityStepper } from "@/components/booking-flow/QuantityStepper";
import { partsLabel } from "@/components/booking-flow/flowTexts";
import { MAX_STAY_NIGHTS, bookingWindow } from "@/lib/availability";
import { MAX_GUESTS_OF_KIND, makeParty, type DraftStay } from "@/lib/bookingDraft";
import { nightsBetween } from "@/lib/pricing";
import type { StayCalendarRules } from "@/lib/stayCalendar";

/** Клетка календаря по умолчанию и то, что в панели занимает не клетки: поля и рамка карточки */
const DEFAULT_CELL = 42;
const CARD_CHROME = 34;

type Panel = "dates" | "guests";

interface Props {
  stay: DraftStay;
  onApply: (stay: DraftStay) => void;
  /** Раскрыть панель дат при первом показе — страница открыта без дат. Фокус не переносится */
  initiallyOpen?: boolean;
}

const texts = siteConfig.booking.flow.stay;
const fields = siteConfig.booking.flow.placement.fields;

function CalendarIcon() {
  return (
    <svg aria-hidden viewBox="0 0 24 24" className="h-5 w-5 shrink-0 text-accent" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
      <rect x="3.5" y="5" width="17" height="15" rx="2.5" />
      <path d="M3.5 10h17M8 3v4M16 3v4" />
    </svg>
  );
}

function GuestsIcon() {
  return (
    <svg aria-hidden viewBox="0 0 24 24" className="h-5 w-5 shrink-0 text-accent" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="8" r="3.5" />
      <path d="M5 20c0-3.6 3.1-6 7-6s7 2.4 7 6" />
    </svg>
  );
}

/**
 * Даты и гости заявки — два отдельных поля, каждое открывает свою небольшую панель. Правка живёт во
 * временной копии и доходит до заявки только по «Готово»; закрытие без «Готово» (Escape, щелчок вне
 * панели, повторный щелчок по полю) параметры не меняет. Открыта одна панель за раз; при закрытии
 * по Escape или «Готово» фокус возвращается на поле. Применённые даты и гости ничего не переписывают
 * в номерах — несоответствия называет страница (lib/bookingDraft.ts).
 */
export function StayBar({ stay, onApply, initiallyOpen = false }: Props) {
  const rootRef = useRef<HTMLElement>(null);
  const datesButton = useRef<HTMLButtonElement>(null);
  const guestsButton = useRef<HTMLButtonElement>(null);
  const calendarRef = useRef<HTMLDivElement>(null);
  const panelId = useId();
  const [open, setOpen] = useState<Panel | null>(initiallyOpen ? "dates" : null);
  const [dates, setDates] = useState<{ checkIn: string | null; checkOut: string | null }>({ checkIn: stay.checkIn, checkOut: stay.checkOut });
  const [counts, setCounts] = useState({ adults: stay.party?.adults ?? 0, children: stay.party?.children ?? 0 });
  const [datesError, setDatesError] = useState(false);
  const [guestsError, setGuestsError] = useState(false);
  const [cell, setCell] = useState(DEFAULT_CELL);

  // На узком телефоне 7 клеток по 42 px не помещаются в панель: клетка сужается по ширине места
  useLayoutEffect(() => {
    const box = calendarRef.current;
    if (open !== "dates" || !box) return;
    const update = () => setCell(Math.min(DEFAULT_CELL, Math.floor((box.clientWidth - CARD_CHROME) / 7)));
    update();
    const observer = new ResizeObserver(update);
    observer.observe(box);
    return () => observer.disconnect();
  }, [open]);

  // Щелчок вне блока параметров закрывает панель без применения
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) setOpen(null);
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [open]);

  const nights = stay.checkIn && stay.checkOut ? nightsBetween(stay.checkIn, stay.checkOut) : 0;
  const { notBefore, notAfter } = bookingWindow();
  const rules: StayCalendarRules = { notBefore, notAfter, maxNights: MAX_STAY_NIGHTS };

  function openPanel(panel: Panel) {
    if (open === panel) {
      close(panel);
      return;
    }
    // Правка начинается с применённых значений: недоведённое в другой панели не переносится
    setDates({ checkIn: stay.checkIn, checkOut: stay.checkOut });
    setCounts({ adults: stay.party?.adults ?? 0, children: stay.party?.children ?? 0 });
    setDatesError(false);
    setGuestsError(false);
    setOpen(panel);
  }

  function close(panel: Panel, restoreFocus = true) {
    setOpen(null);
    if (restoreFocus) requestAnimationFrame(() => (panel === "dates" ? datesButton : guestsButton).current?.focus());
  }

  function applyDates() {
    if (!dates.checkIn || !dates.checkOut) {
      setDatesError(true);
      return;
    }
    onApply({ ...stay, checkIn: dates.checkIn, checkOut: dates.checkOut });
    close("dates");
  }

  /**
   * Состав набирают шагами (дети раньше взрослого — нормальный промежуточный шаг), поэтому до «Готово» ошибки нет.
   * После попытки применить ошибка живая: исправленный состав снимает её сразу.
   */
  function changeCount(kind: "adults" | "children", value: number) {
    const next = { ...counts, [kind]: value };
    setCounts(next);
    if (guestsError) setGuestsError(guestsProblem(next));
  }

  function applyGuests() {
    // Дети без взрослого состав не образуют; пустой выбор (0 и 0) — состав не выбран, и это нормально
    if (guestsProblem(counts)) {
      setGuestsError(true);
      return;
    }
    onApply({ ...stay, party: makeParty(counts.adults, counts.children) });
    close("guests");
  }

  // Ошибка выбора — красная рамка поля и панели без видимого текста; пояснение — для скринридера (FieldProblem)
  const fieldClass = (active: boolean, invalid: boolean) =>
    `flex min-h-[64px] w-full items-center gap-3 rounded-2xl border bg-card px-4 py-3 text-left transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${
      invalid ? "border-[var(--field-invalid)] ring-1 ring-[var(--field-invalid)]" : active ? "border-accent ring-2 ring-accent/20" : "border-black/12 hover:border-accent/50"
    }`;

  const field = (panel: Panel, label: string, value: ReactNode, sub: ReactNode, icon: ReactNode, ref: typeof datesButton) => (
    <button
      ref={ref}
      type="button"
      aria-expanded={open === panel}
      aria-describedby={`${panelId}-${panel}-problem`}
      aria-controls={open === panel ? `${panelId}-${panel}` : undefined}
      onClick={() => openPanel(panel)}
      className={fieldClass(open === panel, panel === "dates" ? datesError : guestsError)}
    >
      {icon}
      <span className="min-w-0">
        <span className="block text-xs text-foreground/65">{label}</span>
        <span className="block truncate text-base font-semibold leading-snug">{value}</span>
        {sub && <span className="block text-xs text-foreground/65">{sub}</span>}
      </span>
    </button>
  );

  return (
    <section
      ref={rootRef}
      aria-label="Параметры проживания"
      className="relative"
      onKeyDown={(event) => {
        if (event.key === "Escape" && open) {
          event.stopPropagation();
          close(open);
        }
      }}
    >
      <FieldProblem id={`${panelId}-dates-problem`} text={datesError ? texts.needBothDates : undefined} />
      <FieldProblem id={`${panelId}-guests-problem`} text={guestsError ? texts.needGuests : undefined} />
      <div className="grid gap-3 sm:grid-cols-2">
        {field(
          "dates",
          fields.dates,
          stay.checkIn && stay.checkOut ? formatDateRange(stay.checkIn, stay.checkOut) : fields.datesPlaceholder,
          nights > 0 ? nightsLabel(nights) : null,
          <CalendarIcon />,
          datesButton
        )}
        {field(
          "guests",
          fields.guests,
          stay.party ? partsLabel(stay.party.adults, stay.party.children) : fields.guestsPlaceholder,
          null,
          <GuestsIcon />,
          guestsButton
        )}
      </div>

      {open === "dates" && (
        <div
          id={`${panelId}-dates`}
          role="group"
          aria-label={fields.dates}
          className="mt-3 max-w-full rounded-2xl border border-black/10 bg-card p-4 shadow-lg sm:absolute sm:left-0 sm:top-full sm:z-30 sm:mt-2 sm:w-fit md:p-5"
        >
          <div ref={calendarRef}>
            <StayCalendar
              rules={rules}
              twoMonthsFrom={900}
              cellSize={cell < DEFAULT_CELL ? cell : undefined}
              checkIn={dates.checkIn}
              checkOut={dates.checkOut}
              onChange={(checkIn, checkOut) => {
                setDates({ checkIn, checkOut });
                // Одна дата — промежуточный выбор, ошибки нет; диапазон выбран целиком — проверяется сразу (правила дат те же, что у поиска)
                setDatesError(Object.keys(validateCompletedRange({ checkIn, checkOut })).length > 0);
              }}
              cardClassName="border border-black/10 bg-background"
            />
          </div>
          <div className="mt-4 flex justify-end">
            <Button size="sm" emphasis="strong" onClick={applyDates}>
              {fields.done}
            </Button>
          </div>
        </div>
      )}

      {open === "guests" && (
        <div
          id={`${panelId}-guests`}
          role="group"
          aria-label={fields.guests}
          className="mt-3 rounded-2xl border border-black/10 bg-card p-4 shadow-lg sm:absolute sm:right-0 sm:top-full sm:z-30 sm:mt-2 sm:w-[22rem] md:p-5"
        >
          <div className="flex flex-col gap-3">
            {(["adults", "children"] as const).map((kind) => {
              const label = fields[kind];
              return (
                <div key={kind} className="flex items-center justify-between gap-4">
                  <span className="text-sm font-medium">{label}</span>
                  <QuantityStepper
                    value={counts[kind]}
                    groupLabel={label}
                    decreaseLabel={`Уменьшить: ${label}`}
                    increaseLabel={`Увеличить: ${label}`}
                    canDecrease={counts[kind] > 0}
                    blocked={counts[kind] >= MAX_GUESTS_OF_KIND}
                    onDecrease={() => changeCount(kind, Math.max(0, counts[kind] - 1))}
                    onIncrease={() => changeCount(kind, Math.min(MAX_GUESTS_OF_KIND, counts[kind] + 1))}
                  />
                </div>
              );
            })}
          </div>
          <div className="mt-4 flex justify-end">
            <Button size="sm" emphasis="strong" onClick={applyGuests}>
              {fields.done}
            </Button>
          </div>
        </div>
      )}
    </section>
  );
}
