"use client";

import { useEffect, useId, useRef, useState } from "react";
import { siteConfig } from "@/config/site.config";
import { resolveLinkHref } from "@/lib/links";
import { Button } from "@/components/ui/Button";
import { BookingSummaryCard } from "@/components/booking/BookingSummaryCard";
import { useBooking } from "@/components/booking/BookingProvider";
import { usePhoneParser } from "@/lib/phoneClient";
import { PHONE_EMPTY_ERROR, PHONE_ERROR } from "@/lib/phoneMessages";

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
  /**
   * Отправка. Возвращает ошибки полей, если их вернул сервер, — они встают у своих полей.
   * Это нужно потому, что проверка в браузере могла не случиться: метаданные телефона
   * грузятся отдельным куском и могут не прийти. Тогда серверная проверка — единственная,
   * и гость обязан понять, что исправить, а не читать «проверьте данные».
   */
  onSubmit: () => Promise<Record<string, string> | undefined>;
  submitting: boolean;
  /** Общий отказ, не привязанный к полю. Может содержать ссылку на телефон отеля */
  error: React.ReactNode;
  /**
   * «← Вернуться к выбору номера» — по своей воле, а не автовозврат из-за отказа сервера или
   * ставшего негодным номера: тот возврат ведёт вызывающая сторона отдельно (BookingWidget) и
   * заново сворачивает полосу дат (см. `collapseKey` в DateCheckPanel).
   */
  onBack: () => void;
  /**
   * Раскладка в две колонки на lg: (поля слева, карточка номера/дат/цены справа) — только
   * на главной, где секция занимает всю ширину и одна узкая колонка оставляла пустую
   * половину. В панели каталога и на странице номера виджет и так в узкой колонке.
   */
  wide?: boolean;
}

/** Порядок обхода полей: в нём же ищется первое ошибочное, чтобы перевести на него фокус */
const FIELD_ORDER: ContactField[] = ["guestName", "contact", "contactEmail", "consent"];

export function ContactFields({ onSubmit, submitting, error, wide = false, onBack }: Props) {
  const {
    guestName,
    setGuestName,
    contact,
    setContact,
    contactEmail,
    setContactEmail,
    consent,
    setConsent,
  } = useBooking();
  const emailSettings = siteConfig.booking.guestEmail;

  const [errors, setErrors] = useState<ContactErrors>({});
  const headingRef = useRef<HTMLHeadingElement>(null);
  const fieldRefs = useRef<Record<ContactField, HTMLElement | null>>({
    guestName: null,
    contact: null,
    contactEmail: null,
    consent: null,
  });
  const idPrefix = useId();
  // Может вернуть null: см. lib/phoneClient.ts — форма от этого не блокируется
  const parsePhone = usePhoneParser();

  // Шаг сменился — сообщаем об этом скринридеру, переводя фокус на заголовок.
  useEffect(() => {
    headingRef.current?.focus({ preventScroll: true });
  }, []);

  const errorId = (field: ContactField) => `${idPrefix}-${field}`;
  const emailHintId = `${idPrefix}-contactEmail-hint`;

  function showErrors(nextErrors: ContactErrors): boolean {
    setErrors(nextErrors);
    const firstInvalid = FIELD_ORDER.find((field) => nextErrors[field]);
    if (!firstInvalid) return false;
    fieldRefs.current[firstInvalid]?.focus();
    return true;
  }

  async function handleConfirm() {
    const nextErrors: ContactErrors = {};
    if (!guestName.trim()) nextErrors.guestName = "Укажите имя";
    // Номер проверяем, только если библиотека разбора доехала. Не доехала — отправляем как
    // есть, проверит сервер: ждать загрузку и держать гостя у запертой формы нельзя.
    const phone = contact.trim();
    if (!phone) nextErrors.contact = PHONE_EMPTY_ERROR;
    else if (parsePhone && !parsePhone(phone)) nextErrors.contact = PHONE_ERROR;
    // Почта необязательна, пока отель не решил иначе. Но заполненный с ошибкой адрес —
    // это хуже пустого поля: гость будет ждать письмо, которое никуда не уйдёт.
    const email = contactEmail.trim();
    if (!email) {
      if (emailSettings.required) nextErrors.contactEmail = "Укажите электронную почту";
    } else if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
      nextErrors.contactEmail = "Проверьте адрес почты";
    }
    if (!consent) nextErrors.consent = "Подтвердите согласие на обработку персональных данных";

    if (showErrors(nextErrors)) return;

    const serverErrors = await onSubmit();
    if (serverErrors) showErrors(serverErrors as ContactErrors);
  }

  const inputClassName = (field: ContactField) =>
    `w-full rounded-xl border bg-card px-4 py-3 text-sm transition-colors
     focus:outline-none focus:border-accent
     ${errors[field] ? "border-red-500" : "border-black/10"}`;

  return (
    <div className={wide ? "" : "max-w-xl"}>
      <button
        type="button"
        onClick={onBack}
        className="text-sm text-accent font-medium hover:brightness-110 transition"
      >
        ← Вернуться к выбору номера
      </button>

      {/* Явные col-start/row-start, а не order: один DOM-порядок должен давать две разные
          раскладки. На lg (только главная, wide=true) — поля сверху слева, карточка «Ваша
          заявка» справа, во всю высоту колонки, кнопка под полями. Без wide и до lg — обычный
          поток: поля → карточка (с разбивкой цены и «Что будет дальше») → кнопка. Карточка
          стоит прямо перед кнопкой, а не перед именем — гость видит, что отправляет и сколько
          это стоит, до «Отправить заявку», а не после длинной ленты в начале формы.
          Без items-start (стандартное stretch): карточка, растянутая на обе строки правой
          колонки, заполняет их суммарную высоту при любой длине полей слева. */}
      <div
        className={wide ? "mt-3 lg:grid lg:grid-cols-[minmax(0,1fr)_340px] lg:gap-x-10" : "mt-3"}
      >
        <div className={wide ? "lg:col-start-1 lg:row-start-1 lg:max-w-xl" : undefined}>
          <h3
            ref={headingRef}
            tabIndex={-1}
            className="text-xl md:text-2xl font-semibold focus:outline-none"
          >
            Остался последний шаг
          </h3>
          <p className="mt-1.5 text-sm opacity-70">
            Оставьте контакты — администратор свяжется с вами и подтвердит наличие.
          </p>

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

            <label className="block">
              <span className="block text-sm font-medium mb-1.5">Телефон</span>
              <input
                ref={(node) => {
                  fieldRefs.current.contact = node;
                }}
                type="tel"
                inputMode="tel"
                autoComplete="tel"
                maxLength={200}
                value={contact}
                onChange={(e) => {
                  setContact(e.target.value);
                  setErrors((current) => ({ ...current, contact: undefined }));
                }}
                placeholder={siteConfig.business.guestPhone.example}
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
        </div>

        <div className={wide ? "mt-6 lg:mt-0 lg:col-start-2 lg:row-start-1 lg:row-span-2" : "mt-6"}>
          <BookingSummaryCard variant="contacts" wide={wide} />
        </div>

        <div
          className={
            wide
              ? "lg:col-start-1 lg:row-start-2 lg:max-w-xl lg:flex lg:flex-col lg:justify-end"
              : undefined
          }
        >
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
