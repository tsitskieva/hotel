"use client";

import { useEffect, useId, useRef, useState } from "react";
import { siteConfig } from "@/config/site.config";
import { resolveLinkHref } from "@/lib/links";
import { Button } from "@/components/ui/Button";
import { useBooking } from "@/components/booking/BookingProvider";
import { useBookingTotals } from "@/components/booking/useBookingTotals";
import {
  formatDateRange,
  formatPrice,
  guestsLabel,
  nightsWord,
} from "@/components/booking/formatting";
import type { ContactType } from "@/types";

type ContactField = "guestName" | "contact" | "contactEmail" | "consent";
type ContactErrors = Partial<Record<ContactField, string>>;

/** Согласие готово к реальной ссылке: появится linkHref в конфиге — подпись поведёт на него.
 *  Пока его нет, ведём на страницу-заглушку отдельного документа о согласии (раздел 12
 *  файла состояния: /legal/personal-data-consent — не то же самое, что политика
 *  конфиденциальности, на которую ведёт первая ссылка в футере). */
function ConsentLabel() {
  const { text, linkLabel, linkHref, stub } = siteConfig.directBooking.consent;
  const href = resolveLinkHref(linkHref, stub);
  const [before, after = ""] = text.split("{link}");

  return (
    <>
      {before}
      {href ? (
        <a
          href={href}
          target="_blank"
          rel="noreferrer"
          className="text-accent underline underline-offset-2 hover:brightness-110"
        >
          {linkLabel}
        </a>
      ) : (
        <span className="underline decoration-dotted underline-offset-2">{linkLabel}</span>
      )}
      {after}
    </>
  );
}

interface Props {
  onSubmit: () => void;
  submitting: boolean;
  error: string | null;
  /**
   * Раскладка в две колонки на lg: (поля слева, карточка номера/дат/цены справа) — только
   * на главной, где секция занимает всю ширину и одна узкая колонка оставляла пустую
   * половину. В панели каталога и на странице номера виджет и так в узкой колонке.
   */
  wide?: boolean;
}

export function ContactFields({ onSubmit, submitting, error, wide = false }: Props) {
  const {
    checkIn,
    checkOut,
    nights,
    adults,
    children,
    guestName,
    setGuestName,
    contactType,
    setContactType,
    contact,
    setContact,
    contactEmail,
    setContactEmail,
    consent,
    setConsent,
    setStep,
  } = useBooking();
  const emailSettings = siteConfig.booking.guestEmail;
  const { room, total } = useBookingTotals();

  const [errors, setErrors] = useState<ContactErrors>({});
  const headingRef = useRef<HTMLHeadingElement>(null);
  const fieldRefs = useRef<Record<ContactField, HTMLElement | null>>({
    guestName: null,
    contact: null,
    contactEmail: null,
    consent: null,
  });
  const idPrefix = useId();

  // Шаг сменился — сообщаем об этом скринридеру, переводя фокус на заголовок.
  useEffect(() => {
    headingRef.current?.focus({ preventScroll: true });
  }, []);

  const errorId = (field: ContactField) => `${idPrefix}-${field}`;
  const emailHintId = `${idPrefix}-contactEmail-hint`;

  function handleConfirm() {
    const nextErrors: ContactErrors = {};
    if (!guestName.trim()) nextErrors.guestName = "Укажите имя";
    if (!contact.trim()) {
      nextErrors.contact = contactType === "phone" ? "Укажите телефон" : "Укажите Telegram";
    }
    // Почта необязательна, пока отель не решил иначе. Но заполненный с ошибкой адрес —
    // это хуже пустого поля: гость будет ждать письмо, которое никуда не уйдёт.
    const email = contactEmail.trim();
    if (!email) {
      if (emailSettings.required) nextErrors.contactEmail = "Укажите электронную почту";
    } else if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
      nextErrors.contactEmail = "Проверьте адрес почты";
    }
    if (!consent) nextErrors.consent = "Подтвердите согласие на обработку персональных данных";

    setErrors(nextErrors);

    const firstInvalid = (["guestName", "contact", "contactEmail", "consent"] as ContactField[]).find(
      (field) => nextErrors[field]
    );
    if (firstInvalid) {
      fieldRefs.current[firstInvalid]?.focus();
      return;
    }

    onSubmit();
  }

  const inputClassName = (field: ContactField) =>
    `w-full rounded-xl border bg-card px-4 py-3 text-sm transition-colors
     focus:outline-none focus:border-accent
     ${errors[field] ? "border-red-500" : "border-black/10"}`;

  return (
    <div className={wide ? "" : "max-w-xl"}>
      <button
        type="button"
        onClick={() => setStep("rooms")}
        className="text-sm text-accent font-medium hover:brightness-110 transition"
      >
        ← Вернуться к выбору номера
      </button>

      <h3
        ref={headingRef}
        tabIndex={-1}
        className="mt-3 text-xl md:text-2xl font-semibold focus:outline-none"
      >
        Остался последний шаг
      </h3>
      <p className="mt-1.5 text-sm opacity-70">
        Оставьте контакты — администратор свяжется с вами и подтвердит наличие.
      </p>

      {/* На широком варианте (только главная) — поля слева, карточка справа; на узком
          и на мобильном — одна колонка, карточка над полями, как и раньше: она идёт первой
          в DOM, и на lg: получает order-2, а не меняет исходный порядок. */}
      <div
        className={wide ? "lg:grid lg:grid-cols-[minmax(0,1fr)_320px] lg:gap-x-8 lg:items-start" : undefined}
      >
        {room && nights > 0 && (
          <div
            className={`mt-4 rounded-xl bg-accent-soft/40 px-4 py-3 text-sm ${wide ? "lg:order-2 lg:mt-0" : ""}`}
          >
            <p className="font-medium">{room.name}</p>
            <p className="mt-0.5 opacity-70">
              {checkIn && checkOut ? formatDateRange(checkIn, checkOut) : ""} · {nights}{" "}
              {nightsWord(nights)} · {guestsLabel(adults, children)}
            </p>
            <p className="mt-1.5 font-semibold">{formatPrice(total)}</p>
          </div>
        )}

        <div className={wide ? "lg:order-1 lg:max-w-xl" : undefined}>
          <div className="mt-5 space-y-4">
            <label className="block">
              <span className="block text-sm font-medium mb-1.5">Имя</span>
              <input
                ref={(node) => {
                  fieldRefs.current.guestName = node;
                }}
                type="text"
                value={guestName}
                onChange={(e) => {
                  setGuestName(e.target.value);
                  setErrors((current) => ({ ...current, guestName: undefined }));
                }}
                placeholder="Как к вам обращаться"
                aria-invalid={Boolean(errors.guestName)}
                aria-describedby={errors.guestName ? errorId("guestName") : undefined}
                className={inputClassName("guestName")}
              />
              {errors.guestName && (
                <p id={errorId("guestName")} className="mt-1.5 text-sm text-red-600">
                  {errors.guestName}
                </p>
              )}
            </label>

            <div className="flex rounded-xl border border-black/10 overflow-hidden w-fit">
              {(["phone", "telegram"] as ContactType[]).map((type) => (
                <button
                  key={type}
                  type="button"
                  onClick={() => setContactType(type)}
                  aria-pressed={contactType === type}
                  className={`px-4 py-2 text-sm transition ${
                    contactType === type ? "bg-accent text-white" : "bg-card hover:bg-accent-soft/40"
                  }`}
                >
                  {type === "phone" ? "Телефон" : "Telegram"}
                </button>
              ))}
            </div>

            <label className="block">
              <span className="block text-sm font-medium mb-1.5">
                {contactType === "phone" ? "Телефон" : "Telegram"}
              </span>
              <input
                ref={(node) => {
                  fieldRefs.current.contact = node;
                }}
                type={contactType === "phone" ? "tel" : "text"}
                value={contact}
                onChange={(e) => {
                  setContact(e.target.value);
                  setErrors((current) => ({ ...current, contact: undefined }));
                }}
                placeholder={contactType === "phone" ? "+7 900 000-00-00" : "@username"}
                aria-invalid={Boolean(errors.contact)}
                aria-describedby={errors.contact ? errorId("contact") : undefined}
                className={inputClassName("contact")}
              />
              {errors.contact && (
                <p id={errorId("contact")} className="mt-1.5 text-sm text-red-600">
                  {errors.contact}
                </p>
              )}
            </label>

            <label className="block">
              <span className="block text-sm font-medium mb-1.5">
                {emailSettings.label}
                {!emailSettings.required && <span className="opacity-60"> — необязательно</span>}
              </span>
              <input
                ref={(node) => {
                  fieldRefs.current.contactEmail = node;
                }}
                type="email"
                inputMode="email"
                autoComplete="email"
                value={contactEmail}
                onChange={(e) => {
                  setContactEmail(e.target.value);
                  setErrors((current) => ({ ...current, contactEmail: undefined }));
                }}
                placeholder="name@example.com"
                aria-invalid={Boolean(errors.contactEmail)}
                aria-describedby={
                  // Пояснение читается всегда, ошибка добавляется к нему, а не заменяет его:
                  // гость должен слышать, зачем поле, даже когда ошибся в адресе
                  errors.contactEmail ? `${emailHintId} ${errorId("contactEmail")}` : emailHintId
                }
                className={inputClassName("contactEmail")}
              />
              <p id={emailHintId} className="mt-1.5 text-sm opacity-70">
                {emailSettings.hint}
              </p>
              {errors.contactEmail && (
                <p id={errorId("contactEmail")} className="mt-1.5 text-sm text-red-600">
                  {errors.contactEmail}
                </p>
              )}
            </label>

            <div>
              <label className="flex items-start gap-3 text-sm cursor-pointer">
                <input
                  ref={(node) => {
                    fieldRefs.current.consent = node;
                  }}
                  type="checkbox"
                  checked={consent}
                  onChange={(e) => {
                    setConsent(e.target.checked);
                    setErrors((current) => ({ ...current, consent: undefined }));
                  }}
                  aria-invalid={Boolean(errors.consent)}
                  aria-describedby={errors.consent ? errorId("consent") : undefined}
                  className="accent-[var(--accent)] w-4 h-4 mt-0.5 shrink-0"
                />
                <span className="opacity-80">
                  <ConsentLabel />
                </span>
              </label>
              {errors.consent && (
                <p id={errorId("consent")} className="mt-1.5 text-sm text-red-600">
                  {errors.consent}
                </p>
              )}
            </div>
          </div>

          <div aria-live="polite">
            {error && <p className="mt-4 text-sm text-red-600">{error}</p>}
          </div>

          <Button
            emphasis="strong"
            onClick={handleConfirm}
            disabled={submitting}
            className="mt-5 w-full disabled:cursor-wait"
          >
            {submitting ? "Отправляем…" : "Отправить заявку"}
          </Button>
        </div>
      </div>
    </div>
  );
}
