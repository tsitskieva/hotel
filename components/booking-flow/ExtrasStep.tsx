"use client";

import { useEffect, useId, type FormEvent } from "react";
import { siteConfig } from "@/config/site.config";
import { Button } from "@/components/ui/Button";
import { primaryTone, outlineTone } from "@/components/booking-flow/buttonTones";
import { ServicePicker } from "@/components/booking-flow/ServicePicker";
import type { BookingFormMode } from "@/lib/bookingFormSettings";
import type { FormCategory } from "@/lib/bookingFormServices";
import type { BookingMode } from "@/lib/bookingMode";
import type { BookingService, PricedRoom } from "@/lib/bookingFlowTotals";
import { contactIssues, type DraftContact } from "@/lib/bookingDraft";
import { PhoneInput } from "@/components/ui/PhoneInput";
import { phoneProblem, toPhoneMask } from "@/lib/phoneMask";
import { PHONE_EMPTY_ERROR, PHONE_ERROR } from "@/lib/phoneMessages";
import { useFieldValidation } from "@/lib/useFieldValidation";
import type { FieldErrors } from "@/lib/apiErrors";

type Field = "name" | "phone" | "email";
const ORDER: Field[] = ["name", "phone", "email"];

interface Props {
  /** Номера заявки с их ценами (`draftTotals`) */
  rooms: PricedRoom[];
  services: readonly BookingService[];
  categories: readonly FormCategory[];
  serviceMode: BookingFormMode;
  bookingMode: BookingMode;
  nights: number;
  contact: DraftContact;
  emailRequired: boolean;
  /** Ошибки полей из ответа сервера (имена полей сервера: guestName, contact, contactEmail) */
  serverErrors: FieldErrors;
  onToggleService: (key: string, serviceId: string) => void;
  onAddServiceToAll: (serviceId: string) => void;
  onContact: (patch: Partial<DraftContact>) => void;
  onContinue: () => void;
  onBack: () => void;
}

/** Заголовок контактов: «Изменить» на шаге проверки ведёт сюда, а не к началу шага, где может быть 30 услуг */
export const CONTACTS_HEADING_ID = "booking-extras-contacts";

const texts = siteConfig.booking.flow.extras;
const emailSettings = siteConfig.booking.guestEmail;

// Красную рамку ошибочного поля даёт app/field-validation.css по `aria-invalid`
const inputClass =
  "w-full rounded-xl border border-black/12 bg-card px-4 py-3 text-base transition-colors focus:outline-none focus-visible:border-accent focus-visible:ring-2 focus-visible:ring-accent/30";

/** Подпись над контактами: заявку подтверждает администратор, при мгновенном подтверждении звонок обещать нельзя */
export function contactsIntroFor(mode: BookingMode): string {
  return mode === "pending" ? texts.contactsIntro : texts.contactsIntroInstant;
}

/**
 * Текст ошибки у поля — по заданию (раздел 8.6) на этой форме он виден, в отличие от общего правила сайта. Цвет —
 * `--booking-error`. Живой регион есть всегда, даже пустой: появившийся вместе с текстом диктор часто не озвучивает.
 */
function ContactProblem({ id, text }: { id: string; text?: string }) {
  return (
    <p id={id} aria-live="polite" className="booking-error text-sm">
      {text && <span className="mt-1.5 block">{text}</span>}
    </p>
  );
}

/**
 * Шаг «Услуги и контакты»: услуги (`ServicePicker`) и контакты. Услуг для формы нет — только контакты, шаг так и называется.
 * Количества услуг нет: сервер считает «с человека» на всех гостей номера и весь период. Все услуги необязательны,
 * поэтому пропускать шаг отдельной кнопкой не нужно. Ошибки контактов — после попытки перейти дальше, а не при уходе из поля.
 */
export function ExtrasStep({
  rooms,
  services,
  categories,
  serviceMode,
  bookingMode,
  nights,
  contact,
  emailRequired,
  serverErrors,
  onToggleService,
  onAddServiceToAll,
  onContact,
  onContinue,
  onBack,
}: Props) {
  const idPrefix = useId();
  const validation = useFieldValidation();

  // Ошибки, которые вернул сервер, показываются у своих полей сразу
  useEffect(() => {
    const keys: Field[] = [];
    if (serverErrors.guestName) keys.push("name");
    if (serverErrors.contact) keys.push("phone");
    if (serverErrors.contactEmail) keys.push("email");
    if (keys.length > 0) validation.reveal(...keys);
    // `validation.reveal` стабилен; следим только за ответом сервера
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [serverErrors]);

  // Черновик мог сохранить номер в старом виде — поле показывает его в маске
  useEffect(() => {
    const masked = toPhoneMask(contact.phone);
    if (masked !== contact.phone) onContact({ phone: masked });
    // Один раз при открытии шага: дальше значение ведёт само поле
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Правила прежние: имя и номер обязательны, почта — если отель этого требует; формат номера — полная маска
  const issues = contactIssues(contact, emailRequired);
  const phoneIssue = phoneProblem(contact.phone, { required: true });
  const problems: Partial<Record<Field, string>> = {
    name: serverErrors.guestName ?? (issues.name ? texts.nameError : undefined),
    phone: serverErrors.contact ?? (phoneIssue === "empty" ? PHONE_EMPTY_ERROR : phoneIssue ? PHONE_ERROR : undefined),
    email: serverErrors.contactEmail ?? (issues.email ? (issues.email === "required" ? "Укажите электронную почту" : "Проверьте адрес почты") : undefined),
  };

  const fieldId = (field: Field) => `${idPrefix}-${field}`;
  const problemId = (field: Field) => `${idPrefix}-${field}-problem`;
  const bind = (field: Field) => ({
    id: fieldId(field),
    "aria-invalid": validation.invalid(field, problems[field]),
  });
  const shownProblem = (field: Field) => (validation.checked(field) ? problems[field] : undefined);

  function submit(event: FormEvent) {
    event.preventDefault();
    if (validation.submit(problems, ORDER, (key) => fieldId(key as Field))) onContinue();
  }

  function change(field: Field, value: string) {
    onContact({ [field]: value });
  }

  const hasServices = services.length > 0 && rooms.length > 0;

  return (
    // «Продолжить» живёт в боковой сводке и нижней панели (вне формы): Enter в поле отправляет форму сам
    <form
      id="booking-extras-form"
      onSubmit={submit}
      onKeyDown={(event) => {
        if (event.key === "Enter" && event.target instanceof HTMLInputElement) {
          event.preventDefault();
          event.currentTarget.requestSubmit();
        }
      }}
      noValidate
    >
      {hasServices && (
        <section aria-labelledby="booking-extras-services" className="mb-10">
          <h2 id="booking-extras-services" className="mb-4 text-[26px] font-semibold leading-tight md:text-[30px]">
            {texts.servicesHeading}
          </h2>
          <ServicePicker rooms={rooms} services={services} categories={categories} mode={serviceMode} nights={nights} onToggle={onToggleService} onAddToAll={onAddServiceToAll} />
        </section>
      )}

      <section className="booking-contacts" aria-labelledby={hasServices ? CONTACTS_HEADING_ID : undefined} aria-label={hasServices ? undefined : texts.contactsHeading}>
        {/* Без услуг заголовок шага и есть «Контакты», а подпись стоит под ним: повторять незачем */}
        {hasServices && (
          <>
            <h2 id={CONTACTS_HEADING_ID} tabIndex={-1} className="text-[26px] font-semibold leading-tight outline-none md:text-[30px]">
              {texts.contactsHeading}
            </h2>
            <p className="mt-1.5 text-[15px] text-foreground/75">{contactsIntroFor(bookingMode)}</p>
          </>
        )}

        <div className="mt-5 grid gap-5 sm:grid-cols-2">
          <div>
            <label htmlFor={`${idPrefix}-name`} className="mb-1.5 block text-sm font-medium">
              {texts.nameLabel} <span aria-hidden className="text-red-600">*</span>
            </label>
            <input
              {...bind("name")}
              type="text"
              autoComplete="name"
              maxLength={200}
              required
              value={contact.name}
              placeholder={texts.namePlaceholder}
              onChange={(event) => change("name", event.target.value)}
              aria-describedby={problemId("name")}
              className={inputClass}
            />
            <ContactProblem id={problemId("name")} text={shownProblem("name")} />
          </div>

          <div>
            <label htmlFor={`${idPrefix}-phone`} className="mb-1.5 block text-sm font-medium">
              {texts.phoneLabel} <span aria-hidden className="text-red-600">*</span>
            </label>
            <PhoneInput
              {...bind("phone")}
              required
              value={contact.phone}
              onValueChange={(value) => change("phone", value)}
              aria-describedby={problemId("phone")}
              className={inputClass}
            />
            <ContactProblem id={problemId("phone")} text={shownProblem("phone")} />
          </div>

          <div className="sm:col-span-2">
            <label htmlFor={`${idPrefix}-email`} className="mb-1.5 block text-sm font-medium">
              {emailSettings.label}
              {emailRequired ? (
                <span aria-hidden className="text-red-600"> *</span>
              ) : (
                <span className="font-normal text-foreground/75"> · {texts.optional}</span>
              )}
            </label>
            <input
              {...bind("email")}
              type="email"
              inputMode="email"
              autoComplete="email"
              maxLength={200}
              required={emailRequired}
              value={contact.email}
              placeholder="name@example.com"
              onChange={(event) => change("email", event.target.value)}
              aria-describedby={`${idPrefix}-email-hint ${problemId("email")}`}
              className={inputClass}
            />
            <p id={`${idPrefix}-email-hint`} className="mt-1.5 text-sm text-foreground/75">
              {bookingMode === "pending" ? emailSettings.hint : texts.emailHintInstant}
            </p>
            <ContactProblem id={problemId("email")} text={shownProblem("email")} />
          </div>
        </div>
      </section>

      {/* На компьютере. Ниже 1080 px назад ведёт ссылка над заголовком, вперёд — нижняя панель */}
      <div className="mt-8 hidden items-center justify-between gap-4 min-[1080px]:flex">
        <Button variant="outline" onClick={onBack} className={outlineTone}>
          <span aria-hidden>←</span> {texts.back}
        </Button>
        <Button type="submit" emphasis="strong" className={primaryTone}>
          {texts.continue} <span aria-hidden>→</span>
        </Button>
      </div>
    </form>
  );
}
