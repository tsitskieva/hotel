"use client";

import { useId, useState, type ReactNode, type RefObject } from "react";
import { siteConfig } from "@/config/site.config";
import { Button } from "@/components/ui/Button";
import { useFieldValidation } from "@/lib/useFieldValidation";
import type { ConsentDocuments } from "@/lib/documentAcceptance";
import { systemDocumentLinkLabel } from "@/lib/documentPaths";
import { HotelContactText } from "@/components/booking/HotelContactText";
import { formatDateRange, formatPrice, nightsLabel, responseTimeLabel } from "@/components/booking/formatting";
import { outlineTone, primaryTone } from "@/components/booking-flow/buttonTones";
import { partsLabel } from "@/components/booking-flow/flowTexts";
import { ServiceLines } from "@/components/booking-flow/SummaryPanel";
import type { DraftTotals } from "@/lib/bookingFlowTotals";
import type { BookingMode } from "@/lib/bookingMode";
import type { DraftContact, DraftStay, DraftStep } from "@/lib/bookingDraft";

interface Props {
  stay: DraftStay;
  totals: DraftTotals;
  contact: DraftContact;
  /** У отеля есть услуги для формы: без них карточки услуг нет, менять там нечего */
  hasServices: boolean;
  bookingMode: BookingMode;
  /** Документы у галочек. Сменилась редакция — галочка этого документа снимается сама */
  documents: ConsentDocuments;
  submitting: boolean;
  /** Отказ сервера или проверки перед отправкой; null — нет */
  error: ReactNode;
  /** Результат прошлой отправки не подтверждён: данные сохранены, повтор — только по решению гостя */
  unknown: boolean;
  /** Начало блока согласий и отправки — к нему ведёт «Перейти к отправке», за его видимостью следит страница */
  anchorRef: RefObject<HTMLDivElement | null>;
  onChange: (step: DraftStep) => void;
  onChangeContacts: () => void;
  onSubmit: () => void;
  onBack: () => void;
}

const flow = siteConfig.booking.flow;
const texts = flow.review;

function SectionCard({ title, change, onChange, locked, children }: { title: string; change: string; onChange: () => void; locked: boolean; children: ReactNode }) {
  return (
    <section className="rounded-2xl border border-black/8 bg-card p-4 md:p-6" aria-label={title}>
      <div className="flex items-start justify-between gap-4">
        <h2 className="pt-1 text-xl font-semibold">{title}</h2>
        <button
          type="button"
          onClick={onChange}
          disabled={locked}
          aria-label={texts.changeLabel({ section: title })}
          className="min-h-11 disabled:opacity-60 shrink-0 rounded-lg px-1 text-[15px] font-semibold text-accent-deep underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        >
          {change}
        </button>
      </div>
      <div className="mt-1">{children}</div>
    </section>
  );
}

/**
 * Подпись флажка со ссылкой на документ в новой вкладке: форма и черновик остаются на месте. `{link}` в тексте заменяется ссылкой.
 */
function ConsentLabel({ text, linkLabel, href }: { text: string; linkLabel: string; href: string }) {
  const [before, after = ""] = text.split("{link}");
  return (
    <>
      {before}
      <a href={href} target="_blank" rel="noopener noreferrer" className="text-accent-deep underline underline-offset-2">
        {linkLabel}
        <span className="sr-only"> ({texts.newTabHint})</span>
      </a>
      {after}
    </>
  );
}

/** Строка под кнопкой отправки: сроки — из настроек рабочего окна (`booking.requests`) */
function holdNote(roomsCount: number): string {
  const { processingWindow, responseHours } = siteConfig.booking.requests;
  const allDay = processingWindow.start === "00:00" && (processingWindow.end === "24:00" || processingWindow.end === "23:59");
  return texts.holdNote({
    roomsCount,
    responseLabel: responseTimeLabel(responseHours),
    windowLabel: allDay ? texts.workingAllDay : texts.workingHours(processingWindow),
  });
}

/**
 * Шаг «Проверка»: компактная сводка без фото и описаний номеров, «Изменить» к нужному шагу, предварительная стоимость и
 * два отдельных согласия (не отмечены заранее, проверяются при отправке, ошибка одна на оба). Согласия и отправка — в
 * потоке страницы, не в панели. Галочка хранит номер редакции, для которой её отметили: согласие не переходит на новую редакцию.
 */
export function ReviewStep({ stay, totals, contact, hasServices, bookingMode, documents, submitting, error, unknown, anchorRef, onChange, onChangeContacts, onSubmit, onBack }: Props) {
  const idPrefix = useId();
  const [termsEdition, setTermsEdition] = useState<number | null>(null);
  const [privacyEdition, setPrivacyEdition] = useState<number | null>(null);
  const terms = termsEdition === documents.booking_terms.editionId;
  const privacy = privacyEdition === documents.consent.editionId;
  const validation = useFieldValidation();

  const consent = siteConfig.directBooking.consent;
  const problems = { terms: terms ? undefined : texts.consentError, privacy: privacy ? undefined : texts.consentError };
  const termsId = `${idPrefix}-terms`;
  const privacyId = `${idPrefix}-privacy`;
  const consentErrorId = `${idPrefix}-consent-error`;
  const consentProblem = validation.checked("terms") && (problems.terms ?? problems.privacy);

  function submit() {
    if (submitting) return;
    if (validation.submit(problems, ["terms", "privacy"], (key) => (key === "terms" ? termsId : privacyId))) onSubmit();
  }

  const extrasCount = totals.rooms.reduce((sum, room) => sum + room.services.length, 0);
  const placed = partsLabel(
    totals.rooms.reduce((sum, room) => sum + room.adults, 0),
    totals.rooms.reduce((sum, room) => sum + room.children, 0)
  );
  const stayLine = [stay.checkIn && stay.checkOut ? formatDateRange(stay.checkIn, stay.checkOut) : null, totals.nights > 0 ? nightsLabel(totals.nights) : null, placed].filter(Boolean).join(" · ");

  return (
    <div className="flex flex-col gap-4">
      <SectionCard title={texts.stay} change={texts.change} locked={submitting} onChange={() => onChange("placement")}>
        <p className="text-[15px] text-foreground/75">{stayLine}</p>
        <ul className="mt-3 divide-y divide-black/8 border-t border-black/8">
          {totals.rooms.map((room) => (
            <li key={room.key} className="flex items-baseline justify-between gap-4 py-3 last:pb-0">
              <div className="min-w-0">
                <p className="break-words text-[15px] font-semibold">{flow.aside.roomLine({ index: room.index + 1, name: room.name })}</p>
                <p className="text-sm text-foreground/75">{partsLabel(room.adults, room.children)}</p>
              </div>
              <p className="shrink-0 text-[15px] tabular-nums">{formatPrice(room.stayAmount)}</p>
            </li>
          ))}
        </ul>
      </SectionCard>

      {hasServices && (
        <SectionCard title={texts.extras} change={texts.change} locked={submitting} onChange={() => onChange("extras")}>
          {extrasCount === 0 ? (
            <p className="text-[15px] text-foreground/75">{texts.noExtras}</p>
          ) : (
            <div className="-mb-3">
              <ServiceLines totals={totals} />
            </div>
          )}
        </SectionCard>
      )}

      <SectionCard title={texts.contacts} change={texts.change} locked={submitting} onChange={onChangeContacts}>
        <p className="break-words text-[15px] font-medium">{contact.name.trim()}</p>
        <p className="text-[15px] text-foreground/75">{contact.phone.trim()}</p>
        {contact.email.trim() && <p className="break-words text-[15px] text-foreground/75">{contact.email.trim()}</p>}
      </SectionCard>

      <section className="rounded-2xl border border-black/8 bg-card p-4 md:p-6" aria-label={texts.total}>
        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
          <h2 className="text-xl font-semibold">{texts.total}</h2>
          <p className="text-[26px] font-bold tabular-nums">{formatPrice(totals.total)}</p>
        </div>
        <p className="mt-1 text-sm text-foreground/75">{bookingMode === "pending" ? texts.terms : texts.termsInstant}</p>

        <div ref={anchorRef} className="mt-5 border-t border-black/8 pt-5">
          <div className="flex flex-col gap-3.5">
            <label className="flex cursor-pointer items-start gap-3 text-[15px]">
              <input
                id={termsId}
                type="checkbox"
                checked={terms}
                onChange={(event) => setTermsEdition(event.target.checked ? documents.booking_terms.editionId : null)}
                aria-invalid={validation.invalid("terms", problems.terms)}
                aria-describedby={consentErrorId}
                className="mt-0.5 h-[22px] w-[22px] shrink-0 accent-[var(--accent-deep)]"
              />
              <span>
                <ConsentLabel text={texts.termsText} linkLabel={systemDocumentLinkLabel("booking_terms")} href={documents.booking_terms.href} />
              </span>
            </label>
            <label className="flex cursor-pointer items-start gap-3 text-[15px]">
              <input
                id={privacyId}
                type="checkbox"
                checked={privacy}
                onChange={(event) => setPrivacyEdition(event.target.checked ? documents.consent.editionId : null)}
                aria-invalid={validation.invalid("privacy", problems.privacy)}
                aria-describedby={consentErrorId}
                className="mt-0.5 h-[22px] w-[22px] shrink-0 accent-[var(--accent-deep)]"
              />
              <span>
                <ConsentLabel text={consent.text} linkLabel={systemDocumentLinkLabel("consent")} href={documents.consent.href} />
              </span>
            </label>
            {/* Живой регион есть всегда; отступ — у текста, чтобы пустой не добавлял промежуток */}
            <p id={consentErrorId} role="status" className="booking-error -mt-3.5 text-sm font-medium">
              {consentProblem && <span className="mt-3.5 block">{consentProblem}</span>}
            </p>
          </div>

          <div aria-live="polite" className="empty:hidden">
            {unknown ? (
              <p role="alert" className="booking-error mt-4 rounded-xl border border-current/30 px-4 py-3 text-sm">
                <HotelContactText text={texts.unknownResult} />
              </p>
            ) : error ? (
              <p role="alert" className="booking-error mt-4 rounded-xl border border-current/30 px-4 py-3 text-sm">
                {error}
              </p>
            ) : null}
          </div>

          <div className="mt-5 flex items-center justify-between gap-3">
            {/* На телефоне назад ведёт ссылка над заголовком, кнопка отправки — во всю ширину */}
            <div className="hidden md:block">
              <Button variant="outline" onClick={onBack} disabled={submitting} className={outlineTone}>
                <span aria-hidden>←</span> {texts.back}
              </Button>
            </div>
            <Button emphasis="strong" onClick={submit} disabled={submitting} aria-busy={submitting} className={`w-full disabled:cursor-wait md:w-auto md:min-w-64 ${primaryTone}`}>
              {submitting ? texts.sending : unknown ? texts.resend : texts.submit}
            </Button>
          </div>
          {bookingMode === "pending" && <p className="mt-3.5 text-sm leading-snug text-foreground/75">{holdNote(totals.rooms.length)}</p>}
        </div>
      </section>
    </div>
  );
}
