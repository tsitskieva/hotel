"use client";

import { useId, useRef, useState, type FormEvent } from "react";
import { siteConfig } from "@/config/site.config";
import { Button } from "@/components/ui/Button";
import { formatPrice, formatServicePrice, guestsLabel } from "@/components/booking/formatting";
import type { PricedRoom } from "@/lib/bookingFlowTotals";
import type { BookingService } from "@/lib/bookingFlowTotals";
import { contactIssues, type DraftContact } from "@/lib/bookingDraft";
import { usePhoneParser } from "@/lib/phoneClient";
import { PHONE_EMPTY_ERROR, PHONE_ERROR } from "@/lib/phoneMessages";
import type { FieldErrors } from "@/lib/apiErrors";

type Field = "name" | "phone" | "email";
const ORDER: Field[] = ["name", "phone", "email"];

interface Props {
  /** Номера заявки с их ценами (`draftTotals`) */
  rooms: PricedRoom[];
  services: readonly BookingService[];
  nights: number;
  contact: DraftContact;
  emailRequired: boolean;
  /** Ошибки полей из ответа сервера (имена полей сервера: guestName, contact, contactEmail) */
  serverErrors: FieldErrors;
  onToggleService: (key: string, serviceId: string) => void;
  onContact: (patch: Partial<DraftContact>) => void;
  onContinue: () => void;
  onBack: () => void;
}

const flow = siteConfig.booking.flow;
const texts = flow.extras;
const emailSettings = siteConfig.booking.guestEmail;

const inputClass = (invalid: boolean) =>
  `w-full rounded-xl border bg-card px-4 py-3 text-base transition-colors focus:outline-none focus-visible:border-accent focus-visible:ring-2 focus-visible:ring-accent/30 ${
    invalid ? "border-red-600" : "border-black/12"
  }`;

/**
 * Шаг «Дополнительно»: услуги по номерам (существующие активные услуги, `upsellIds`) и контакты.
 * Количества услуг нет: сервер считает «с человека» на всех гостей номера и весь период. Все
 * услуги необязательны, поэтому пропускать шаг отдельной кнопкой не нужно.
 */
export function ExtrasStep({
  rooms,
  services,
  nights,
  contact,
  emailRequired,
  serverErrors,
  onToggleService,
  onContact,
  onContinue,
  onBack,
}: Props) {
  const parsePhone = usePhoneParser();
  const idPrefix = useId();
  const refs = useRef<Record<Field, HTMLInputElement | null>>({ name: null, phone: null, email: null });
  const [errors, setErrors] = useState<Partial<Record<Field, string>>>({});
  const merged: Partial<Record<Field, string>> = {
    name: errors.name ?? serverErrors.guestName,
    phone: errors.phone ?? serverErrors.contact,
    email: errors.email ?? serverErrors.contactEmail,
  };

  const errorId = (field: Field) => `${idPrefix}-${field}-error`;

  function validate(): boolean {
    const issues = contactIssues(contact, emailRequired);
    const next: Partial<Record<Field, string>> = {};
    if (issues.name) next.name = texts.nameError;
    if (issues.phone) next.phone = PHONE_EMPTY_ERROR;
    // Формат — если библиотека разбора доехала; не доехала — проверит сервер, форму не запираем
    else if (parsePhone && !parsePhone(contact.phone.trim())) next.phone = PHONE_ERROR;
    if (issues.email) next.email = issues.email === "required" ? "Укажите электронную почту" : "Проверьте адрес почты";
    setErrors(next);
    const first = ORDER.find((field) => next[field]);
    if (first) refs.current[first]?.focus();
    return !first;
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (validate()) onContinue();
  }

  function change(field: Field, value: string) {
    onContact({ [field]: value });
    setErrors((current) => ({ ...current, [field]: undefined }));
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
        <section aria-labelledby="booking-extras-services" className="mt-8">
          <h2 id="booking-extras-services" className="text-2xl font-semibold">
            {texts.servicesHeading}
          </h2>
          <ul className="mt-4 flex flex-col gap-4">
            {rooms.map((room) => (
              <li key={room.key} className="rounded-2xl border border-black/8 bg-card">
                <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-b border-black/8 px-4 py-3 md:px-5">
                  <h3 className="text-base font-semibold">{texts.roomTitle({ index: room.index + 1, name: room.name })}</h3>
                  <p className="text-sm text-foreground/65">{guestsLabel(room.adults, room.children)}</p>
                </div>
                <ul className="divide-y divide-black/8">
                  {services.map((service) => {
                    const chosen = room.services.find((entry) => entry.service.id === service.id);
                    const perPerson = service.unit === "per_person" || service.unit === "per_person_per_night";
                    return (
                      <li key={service.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-3 md:px-5">
                        <div className="min-w-0 flex-1 basis-56">
                          <p className="text-sm font-medium">{service.name}</p>
                          {service.description && <p className="mt-0.5 line-clamp-2 text-sm text-foreground/65">{service.description}</p>}
                          <p className="mt-0.5 text-sm text-foreground/75">
                            {formatServicePrice(service)}
                            {perPerson && ` · ${texts.forAllGuests}`}
                            {chosen && nights > 0 && (
                              <span className="font-medium text-foreground"> · {formatPrice(chosen.line.amount)}</span>
                            )}
                          </p>
                        </div>
                        <Button
                          size="sm"
                          variant={chosen ? "accent" : "outline"}
                          aria-pressed={Boolean(chosen)}
                          aria-label={(chosen ? texts.removeLabel : texts.addLabel)({ serviceName: service.name, roomIndex: room.index + 1 })}
                          onClick={() => onToggleService(room.key, service.id)}
                        >
                          {chosen ? texts.remove : texts.add}
                        </Button>
                      </li>
                    );
                  })}
                </ul>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section aria-labelledby="booking-extras-contacts" className="mt-10">
        <h2 id="booking-extras-contacts" className="text-2xl font-semibold">
          {texts.contactsHeading}
        </h2>
        <p className="mt-1 text-sm text-foreground/70">{texts.contactsIntro}</p>

        <div className="mt-5 grid gap-5 sm:grid-cols-2">
          <div>
            <label htmlFor={`${idPrefix}-name`} className="mb-1.5 block text-sm font-medium">
              {texts.nameLabel} <span aria-hidden className="text-red-600">*</span>
            </label>
            <input
              id={`${idPrefix}-name`}
              ref={(node) => {
                refs.current.name = node;
              }}
              type="text"
              autoComplete="name"
              maxLength={200}
              required
              value={contact.name}
              placeholder={texts.namePlaceholder}
              onChange={(event) => change("name", event.target.value)}
              aria-invalid={Boolean(merged.name)}
              aria-describedby={merged.name ? errorId("name") : undefined}
              className={inputClass(Boolean(merged.name))}
            />
            {merged.name && (
              <p id={errorId("name")} className="mt-1.5 text-sm text-red-700">
                {merged.name}
              </p>
            )}
          </div>

          <div>
            <label htmlFor={`${idPrefix}-phone`} className="mb-1.5 block text-sm font-medium">
              {texts.phoneLabel} <span aria-hidden className="text-red-600">*</span>
            </label>
            <input
              id={`${idPrefix}-phone`}
              ref={(node) => {
                refs.current.phone = node;
              }}
              type="tel"
              inputMode="tel"
              autoComplete="tel"
              maxLength={200}
              required
              value={contact.phone}
              placeholder={siteConfig.business.guestPhone.example}
              onChange={(event) => change("phone", event.target.value)}
              aria-invalid={Boolean(merged.phone)}
              aria-describedby={merged.phone ? errorId("phone") : undefined}
              className={inputClass(Boolean(merged.phone))}
            />
            {merged.phone && (
              <p id={errorId("phone")} className="mt-1.5 text-sm text-red-700">
                {merged.phone}
              </p>
            )}
          </div>

          <div className="sm:col-span-2">
            <label htmlFor={`${idPrefix}-email`} className="mb-1.5 block text-sm font-medium">
              {emailSettings.label}
              {emailRequired ? (
                <span aria-hidden className="text-red-600"> *</span>
              ) : (
                <span className="font-normal text-foreground/60"> · {texts.optional}</span>
              )}
            </label>
            <input
              id={`${idPrefix}-email`}
              ref={(node) => {
                refs.current.email = node;
              }}
              type="email"
              inputMode="email"
              autoComplete="email"
              maxLength={200}
              required={emailRequired}
              value={contact.email}
              placeholder="name@example.com"
              onChange={(event) => change("email", event.target.value)}
              aria-invalid={Boolean(merged.email)}
              aria-describedby={merged.email ? `${idPrefix}-email-hint ${errorId("email")}` : `${idPrefix}-email-hint`}
              className={inputClass(Boolean(merged.email))}
            />
            <p id={`${idPrefix}-email-hint`} className="mt-1.5 text-sm text-foreground/65">
              {emailSettings.hint}
            </p>
            {merged.email && (
              <p id={errorId("email")} className="mt-1 text-sm text-red-700">
                {merged.email}
              </p>
            )}
          </div>
        </div>
      </section>

      <div className="mt-8">
        <Button variant="outline" onClick={onBack} className="sm:w-auto">
          <span aria-hidden>←</span> {texts.back}
        </Button>
      </div>
    </form>
  );
}
