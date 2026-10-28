"use client";

import { useId, useState, type ReactNode, type RefObject } from "react";
import { siteConfig } from "@/config/site.config";
import { Button } from "@/components/ui/Button";
import { FieldProblem } from "@/components/ui/FieldProblem";
import { useFieldValidation } from "@/lib/useFieldValidation";
import { legalDocumentHref } from "@/lib/legalDocumentPaths";
import { resolveLinkHref } from "@/lib/links";
import { HotelContactText } from "@/components/booking/HotelContactText";
import { formatDateRange, formatPrice, nightsLabel } from "@/components/booking/formatting";
import { partsLabel } from "@/components/booking-flow/flowTexts";
import type { DraftTotals } from "@/lib/bookingFlowTotals";
import type { DraftContact, DraftStay, DraftStep } from "@/lib/bookingDraft";

interface Props {
  stay: DraftStay;
  totals: DraftTotals;
  contact: DraftContact;
  submitting: boolean;
  /** Отказ сервера или проверки перед отправкой; null — нет */
  error: ReactNode;
  /** Результат прошлой отправки не подтверждён: данные сохранены, повтор — только по решению гостя */
  unknown: boolean;
  /** Начало блока согласий и отправки — к нему ведёт «Перейти к отправке», за его видимостью следит страница */
  anchorRef: RefObject<HTMLDivElement | null>;
  onChange: (step: DraftStep) => void;
  onSubmit: () => void;
  onBack: () => void;
}

const flow = siteConfig.booking.flow;
const texts = flow.review;

function SectionCard({ title, change, onChange, children }: { title: string; change: string; onChange: () => void; children: ReactNode }) {
  return (
    <section className="rounded-2xl border border-black/8 bg-card p-4 md:p-6" aria-label={title}>
      <div className="flex items-start justify-between gap-4">
        <h2 className="text-xl font-semibold">{title}</h2>
        <button
          type="button"
          onClick={onChange}
          aria-label={texts.changeLabel({ section: title })}
          className="shrink-0 rounded-lg px-1 text-sm font-medium text-accent-deep underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        >
          {change}
        </button>
      </div>
      <div className="mt-3">{children}</div>
    </section>
  );
}

/**
 * Подпись флажка со ссылкой на проект документа в новой вкладке: форма и черновик остаются на месте. `{link}` в тексте
 * заменяется ссылкой; нет адреса (его нет у документа клиента) — остаётся обычный текст подписи.
 */
function ConsentLabel({ text, linkLabel, href }: { text: string; linkLabel: string; href: string | null }) {
  const [before, after = ""] = text.split("{link}");
  return (
    <>
      {before}
      {href ? (
        <a href={href} target="_blank" rel="noopener noreferrer" className="text-accent-deep underline underline-offset-2">
          {linkLabel}
          <span className="sr-only"> (откроется в новой вкладке)</span>
        </a>
      ) : (
        linkLabel
      )}
      {after}
    </>
  );
}

/**
 * Шаг «Проверка»: компактная сводка без фото и описаний номеров, «Изменить» к нужному шагу,
 * предварительная стоимость и два отдельных согласия (не отмечены заранее, проверяются здесь).
 * Согласия и отправка — одним блоком в потоке страницы, не в панели.
 */
export function ReviewStep({ stay, totals, contact, submitting, error, unknown, anchorRef, onChange, onSubmit, onBack }: Props) {
  const idPrefix = useId();
  const [terms, setTerms] = useState(false);
  const [privacy, setPrivacy] = useState(false);
  const validation = useFieldValidation();

  const consent = siteConfig.directBooking.consent;
  // Согласия не отмечены заранее; красными становятся после ухода из галочки или попытки отправки, текста ошибки на экране нет
  const problems = { terms: terms ? undefined : texts.termsError, privacy: privacy ? undefined : texts.privacyError };
  const termsId = `${idPrefix}-terms`;
  const privacyId = `${idPrefix}-privacy`;

  function submit() {
    if (submitting) return;
    if (validation.submit(problems, ["terms", "privacy"], (key) => (key === "terms" ? termsId : privacyId))) onSubmit();
  }

  const extrasCount = totals.rooms.reduce((sum, room) => sum + room.services.length, 0);

  return (
    <div className="mt-8 flex flex-col gap-4">
      <SectionCard title={texts.stay} change={texts.change} onChange={() => onChange("placement")}>
        <p className="text-sm font-medium">
          {stay.checkIn && stay.checkOut ? formatDateRange(stay.checkIn, stay.checkOut) : ""}
          {totals.nights > 0 && <span className="font-normal text-foreground/70"> · {nightsLabel(totals.nights)}</span>}
        </p>
        <p className="text-sm text-foreground/70">
          {partsLabel(
            totals.rooms.reduce((sum, room) => sum + room.adults, 0),
            totals.rooms.reduce((sum, room) => sum + room.children, 0)
          )}
        </p>
        <ul className="mt-3 divide-y divide-black/8">
          {totals.rooms.map((room) => (
            <li key={room.key} className="flex items-baseline justify-between gap-4 py-2.5 first:pt-0 last:pb-0">
              <div className="min-w-0">
                <p className="text-sm font-medium">{flow.aside.roomLine({ index: room.index + 1, name: room.name })}</p>
                <p className="text-sm text-foreground/65">{partsLabel(room.adults, room.children)}</p>
              </div>
              <p className="shrink-0 text-sm font-medium tabular-nums">{formatPrice(room.stayAmount)}</p>
            </li>
          ))}
        </ul>
      </SectionCard>

      <SectionCard title={texts.extras} change={texts.change} onChange={() => onChange("extras")}>
        {extrasCount === 0 ? (
          <p className="text-sm text-foreground/70">{texts.noExtras}</p>
        ) : (
          <ul className="divide-y divide-black/8">
            {totals.rooms
              .filter((room) => room.services.length > 0)
              .map((room) => (
                <li key={room.key} className="py-2.5 first:pt-0 last:pb-0">
                  <p className="text-sm font-medium">{flow.aside.roomLine({ index: room.index + 1, name: room.name })}</p>
                  <ul className="mt-1 flex flex-col gap-1">
                    {room.services.map(({ service, line }) => (
                      <li key={service.id} className="flex items-baseline justify-between gap-4 text-sm">
                        <span className="min-w-0 text-foreground/80">{service.name}</span>
                        <span className="shrink-0 tabular-nums">{formatPrice(line.amount)}</span>
                      </li>
                    ))}
                  </ul>
                </li>
              ))}
          </ul>
        )}
      </SectionCard>

      <SectionCard title={texts.contacts} change={texts.change} onChange={() => onChange("extras")}>
        <p className="text-sm font-medium">{contact.name.trim()}</p>
        <p className="text-sm text-foreground/75">{contact.phone.trim()}</p>
        {contact.email.trim() && <p className="break-words text-sm text-foreground/75">{contact.email.trim()}</p>}
      </SectionCard>

      <section className="rounded-2xl border border-black/8 bg-card p-4 md:p-6" aria-label={texts.total}>
        <div className="flex items-baseline justify-between gap-4">
          <h2 className="text-xl font-semibold">{texts.total}</h2>
          <p className="text-2xl font-semibold tabular-nums">{formatPrice(totals.total)}</p>
        </div>
        <p className="mt-1 text-sm text-foreground/70">
          {texts.terms}
        </p>
      </section>

      <div ref={anchorRef} className="scroll-mt-[calc(var(--header-height)+16px)] rounded-2xl border border-black/8 bg-card p-4 md:p-6">
        <div className="flex flex-col gap-4">
          <div>
            <label className="flex cursor-pointer items-start gap-3 text-sm">
              <input
                id={termsId}
                type="checkbox"
                checked={terms}
                onChange={(event) => setTerms(event.target.checked)}
                onBlur={() => validation.touch("terms")}
                aria-invalid={validation.invalid("terms", problems.terms)}
                aria-describedby={`${termsId}-problem`}
                className="mt-0.5 h-5 w-5 shrink-0 accent-[var(--accent)]"
              />
              <span>
                <ConsentLabel text={texts.termsText} linkLabel={texts.termsLinkLabel} href={legalDocumentHref("booking")} />
              </span>
            </label>
            <FieldProblem id={`${termsId}-problem`} text={validation.checked("terms") ? problems.terms : undefined} />
          </div>

          <div>
            <label className="flex cursor-pointer items-start gap-3 text-sm">
              <input
                id={privacyId}
                type="checkbox"
                checked={privacy}
                onChange={(event) => setPrivacy(event.target.checked)}
                onBlur={() => validation.touch("privacy")}
                aria-invalid={validation.invalid("privacy", problems.privacy)}
                aria-describedby={`${privacyId}-problem`}
                className="mt-0.5 h-5 w-5 shrink-0 accent-[var(--accent)]"
              />
              <span>
                <ConsentLabel text={consent.text} linkLabel={consent.linkLabel} href={resolveLinkHref(consent.linkHref, consent.stub)} />
              </span>
            </label>
            <FieldProblem id={`${privacyId}-problem`} text={validation.checked("privacy") ? problems.privacy : undefined} />
          </div>
        </div>

        <div aria-live="polite" className="empty:hidden">
          {unknown ? (
            <p role="alert" className="mt-4 rounded-xl border border-red-700/30 px-4 py-3 text-sm text-red-700">
              <HotelContactText text={texts.unknownResult} />
            </p>
          ) : error ? (
            <p role="alert" className="mt-4 rounded-xl border border-red-700/30 px-4 py-3 text-sm text-red-700">
              {error}
            </p>
          ) : null}
        </div>

        <div className="mt-5 flex flex-col-reverse gap-3 sm:flex-row sm:items-center sm:justify-between">
          <Button variant="outline" onClick={onBack} disabled={submitting}>
            <span aria-hidden>←</span> {texts.back}
          </Button>
          <Button emphasis="strong" onClick={submit} disabled={submitting} aria-busy={submitting} className="disabled:cursor-wait sm:min-w-64">
            {submitting ? texts.sending : unknown ? texts.resend : texts.submit}
          </Button>
        </div>
      </div>
    </div>
  );
}
