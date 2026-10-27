"use client";

import { useEffect, useId, useRef, useState } from "react";
import { siteConfig } from "@/config/site.config";
import { resolveLinkHref } from "@/lib/links";
import { Button } from "@/components/ui/Button";
import { BookingSummaryCard } from "@/components/booking/BookingSummaryCard";
import { useBooking } from "@/components/booking/BookingProvider";
import { FieldProblem } from "@/components/ui/FieldProblem";
import { PhoneInput } from "@/components/ui/PhoneInput";
import { useFieldValidation } from "@/lib/useFieldValidation";
import { EMAIL_PATTERN } from "@/lib/bookingDraft";
import { phoneProblem, toPhoneMask } from "@/lib/phoneMask";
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

  // Ошибки, которые вернул сервер, встают у своих полей и показываются сразу; правится поле — ошибка снимается
  const [serverErrors, setServerErrors] = useState<ContactErrors>({});
  const headingRef = useRef<HTMLHeadingElement>(null);
  const idPrefix = useId();
  const validation = useFieldValidation();

  // Шаг сменился — сообщаем об этом скринридеру, переводя фокус на заголовок.
  useEffect(() => {
    headingRef.current?.focus({ preventScroll: true });
  }, []);

  // Черновик мог сохранить номер в старом виде — поле показывает его в маске
  useEffect(() => {
    const masked = toPhoneMask(contact);
    if (masked !== contact) setContact(masked);
    // Один раз при открытии шага: дальше значение ведёт само поле
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const fieldId = (field: ContactField) => `${idPrefix}-${field}`;
  const problemId = (field: ContactField) => `${idPrefix}-${field}-problem`;
  const emailHintId = `${idPrefix}-contactEmail-hint`;

  // Правила не изменились: имя обязательно; номер обязателен и полон; почта необязательна, пока отель не решил иначе,
  // но заполненный с ошибкой адрес хуже пустого поля — гость будет ждать письмо, которое никуда не уйдёт
  const email = contactEmail.trim();
  const phoneIssue = phoneProblem(contact, { required: true });
  const problems: ContactErrors = {
    guestName: serverErrors.guestName ?? (guestName.trim() ? undefined : "Укажите имя"),
    contact: serverErrors.contact ?? (phoneIssue === "empty" ? PHONE_EMPTY_ERROR : phoneIssue ? PHONE_ERROR : undefined),
    contactEmail:
      serverErrors.contactEmail ??
      (!email
        ? emailSettings.required
          ? "Укажите электронную почту"
          : undefined
        : EMAIL_PATTERN.test(email)
          ? undefined
          : "Проверьте адрес почты"),
    consent: serverErrors.consent ?? (consent ? undefined : "Подтвердите согласие на обработку персональных данных"),
  };

  const clearServerError = (field: ContactField) => setServerErrors((current) => (current[field] ? { ...current, [field]: undefined } : current));

  function bind(field: ContactField) {
    return {
      id: fieldId(field),
      onBlur: () => validation.touch(field),
      "aria-invalid": validation.invalid(field, problems[field]),
    };
  }
  const shownProblem = (field: ContactField) => (validation.checked(field) ? problems[field] : undefined);

  async function handleConfirm() {
    if (!validation.submit(problems, FIELD_ORDER, (key) => fieldId(key as ContactField))) return;

    const returned = (await onSubmit()) as ContactErrors | undefined;
    if (returned) {
      setServerErrors(returned);
      validation.reveal(...(Object.keys(returned) as ContactField[]));
      const first = FIELD_ORDER.find((field) => returned[field]);
      if (first) document.getElementById(fieldId(first))?.focus();
    }
  }

  const inputClassName =
    "w-full rounded-xl border border-black/10 bg-card px-4 py-3 text-sm transition-colors focus:outline-none focus:border-accent";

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
            <div>
              <label htmlFor={fieldId("guestName")} className="block text-sm font-medium mb-1.5">
                Имя
              </label>
              <input
                {...bind("guestName")}
                type="text"
                autoComplete="name"
                value={guestName}
                onChange={(e) => {
                  setGuestName(e.target.value);
                  clearServerError("guestName");
                }}
                placeholder="Как к вам обращаться"
                aria-describedby={problemId("guestName")}
                className={inputClassName}
              />
              <FieldProblem id={problemId("guestName")} text={shownProblem("guestName")} />
            </div>

            <div>
              <label htmlFor={fieldId("contact")} className="block text-sm font-medium mb-1.5">
                Телефон
              </label>
              <PhoneInput
                {...bind("contact")}
                value={contact}
                onValueChange={(value) => {
                  setContact(value);
                  clearServerError("contact");
                }}
                aria-describedby={problemId("contact")}
                className={inputClassName}
              />
              <FieldProblem id={problemId("contact")} text={shownProblem("contact")} />
            </div>

            <div>
              <label htmlFor={fieldId("contactEmail")} className="block text-sm font-medium mb-1.5">
                {emailSettings.label}
                {!emailSettings.required && <span className="opacity-60"> — необязательно</span>}
              </label>
              <input
                {...bind("contactEmail")}
                type="email"
                inputMode="email"
                autoComplete="email"
                value={contactEmail}
                onChange={(e) => {
                  setContactEmail(e.target.value);
                  clearServerError("contactEmail");
                }}
                placeholder="name@example.com"
                // Пояснение читается всегда, пояснение ошибки добавляется к нему, а не заменяет его:
                // гость должен слышать, зачем поле, даже когда ошибся в адресе
                aria-describedby={`${emailHintId} ${problemId("contactEmail")}`}
                className={inputClassName}
              />
              <p id={emailHintId} className="mt-1.5 text-sm opacity-70">
                {emailSettings.hint}
              </p>
              <FieldProblem id={problemId("contactEmail")} text={shownProblem("contactEmail")} />
            </div>

            <div>
              <label className="flex items-start gap-3 text-sm cursor-pointer">
                <input
                  {...bind("consent")}
                  type="checkbox"
                  checked={consent}
                  onChange={(e) => {
                    setConsent(e.target.checked);
                    clearServerError("consent");
                  }}
                  aria-describedby={problemId("consent")}
                  className="accent-[var(--accent)] w-4 h-4 mt-0.5 shrink-0"
                />
                <span className="opacity-80">
                  <ConsentLabel />
                </span>
              </label>
              <FieldProblem id={problemId("consent")} text={shownProblem("consent")} />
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
