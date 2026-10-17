"use client";

import { useEffect, useRef } from "react";
import { siteConfig } from "@/config/site.config";
import { Button } from "@/components/ui/Button";
import { useHotelContact } from "@/components/booking/HotelContactText";
import { formatDateRange, formatPrice, guestsWord, nightsLabel, roomsWord } from "@/components/booking/formatting";
import type { StoredResult } from "@/lib/bookingDraftStorage";
import { guestRequestPath } from "@/lib/guestLink";
import { nightsBetween } from "@/lib/pricing";

const texts = siteConfig.booking.flow.done;

/**
 * «Заявка отправлена»: только факты ответа сервера (номер заявки, сумма, текст о сроках) и состав
 * заявки. Подтверждённой бронью заявка не называется: её подтверждает отель.
 */
export function SuccessView({ result, onAnother }: { result: StoredResult; onAnother: () => void }) {
  const headingRef = useRef<HTMLHeadingElement>(null);
  const contact = useHotelContact();
  const nights = nightsBetween(result.checkIn, result.checkOut);

  useEffect(() => {
    headingRef.current?.focus();
  }, []);

  const facts: [string, string][] = [
    [texts.dates, `${formatDateRange(result.checkIn, result.checkOut)} · ${nightsLabel(nights)}`],
    [texts.rooms, `${result.roomsCount} ${roomsWord(result.roomsCount)}`],
    [texts.guests, `${result.guestsCount} ${guestsWord(result.guestsCount)}`],
    [texts.total, formatPrice(result.total)],
  ];

  return (
    <div className="mx-auto max-w-2xl px-1 py-4 text-center md:py-8">
      <span aria-hidden className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-accent-soft text-3xl text-accent-deep">
        ✓
      </span>
      <h1 ref={headingRef} tabIndex={-1} className="mt-5 text-3xl font-semibold leading-tight outline-none md:text-4xl">
        {texts.heading}
      </h1>
      <p className="mx-auto mt-3 max-w-xl text-base text-foreground/75 md:text-lg">{texts.text}</p>

      <div className="mt-8 rounded-2xl border border-black/8 bg-card p-5 text-left md:p-6">
        <p className="text-sm text-foreground/65">{texts.requestNumber}</p>
        <p className="mt-0.5 text-2xl font-semibold">№{result.id}</p>
        <dl className="mt-4 divide-y divide-black/8 text-sm">
          {facts.map(([label, value]) => (
            <div key={label} className="flex items-baseline justify-between gap-4 py-2.5">
              <dt className="text-foreground/65">{label}</dt>
              <dd className="text-right font-medium tabular-nums">{value}</dd>
            </div>
          ))}
        </dl>
      </div>

      <div className="mt-4 rounded-2xl border border-black/8 bg-accent-soft/40 p-5 text-left md:p-6">
        <h2 className="text-lg font-semibold">{texts.nextHeading}</h2>
        <p className="mt-1.5 text-sm text-foreground/80">{result.message}</p>
        {result.emailSentTo && <p className="mt-2 text-sm text-foreground/80">{texts.emailSent({ email: result.emailSentTo })}</p>}
      </div>

      <div className="mt-6 flex flex-col gap-3 sm:flex-row sm:justify-center">
        <Button href="/" emphasis="strong">
          {texts.home}
        </Button>
        {contact && (
          <Button href={contact.href} variant="outline">
            {texts.contact}
          </Button>
        )}
        {result.requestToken && (
          <Button href={guestRequestPath(result.requestToken)} variant="outline">
            {texts.openRequest}
          </Button>
        )}
      </div>
      <p className="mt-5">
        <button
          type="button"
          onClick={onAnother}
          className="rounded-lg text-sm font-medium text-accent-deep underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        >
          {texts.another}
        </button>
      </p>
    </div>
  );
}
