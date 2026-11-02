"use client";

import { useEffect, useRef } from "react";
import { siteConfig } from "@/config/site.config";
import { Button } from "@/components/ui/Button";
import { CopyLinkButton } from "@/components/booking/CopyLinkButton";
import { outlineTone, primaryTone } from "@/components/booking-flow/buttonTones";
import { formatDateRange, formatPrice, nightsLabel, roomsWord } from "@/components/booking/formatting";
import { rememberRequest } from "@/components/booking/requestMemory";
import { CheckIcon } from "@/components/rooms-catalog/CatalogIcons";
import type { StoredResult } from "@/lib/bookingDraftStorage";
import { guestRequestPath } from "@/lib/guestLink";
import { nightsBetween } from "@/lib/pricing";

const texts = siteConfig.booking.flow.done;

/**
 * Экран после отправки: факты ответа сервера (номер, сумма, текст о сроках, письмо). Заявка подтверждённой бронью не
 * называется: её подтверждает отель; при `BOOKING_MODE=instant` запись уже подтверждена, и экран говорит об этом.
 * Появляется только после отправки в браузере (`result` восстанавливается из sessionStorage), поэтому адрес ссылки
 * можно собрать сразу: на сервере этот экран не рисуется.
 */
export function SuccessView({ result, onAnother }: { result: StoredResult; onAnother: () => void }) {
  const headingRef = useRef<HTMLHeadingElement>(null);
  const nights = nightsBetween(result.checkIn, result.checkOut);
  const instant = result.status === "confirmed";
  const requestPath = result.requestToken ? guestRequestPath(result.requestToken) : null;
  const requestUrl = requestPath ? new URL(requestPath, window.location.origin) : null;

  useEffect(() => {
    headingRef.current?.focus({ preventScroll: true });
  }, []);

  // Заявка остаётся в браузере: у гостя без почты закрытая вкладка означала бы потерянную ссылку (напоминает RequestReminder)
  useEffect(() => {
    if (result.requestToken) rememberRequest({ id: result.id, token: result.requestToken });
  }, [result.id, result.requestToken]);

  const facts = [
    formatDateRange(result.checkIn, result.checkOut),
    nightsLabel(nights),
    `${result.roomsCount} ${roomsWord(result.roomsCount)}`,
    formatPrice(result.total),
  ].join(" · ");

  return (
    <section className="mx-auto max-w-[720px] rounded-3xl border border-black/8 bg-card px-[18px] py-6 md:px-11 md:py-10">
      <span aria-hidden className="flex h-[60px] w-[60px] items-center justify-center rounded-full bg-accent-deep text-white">
        <CheckIcon className="h-7 w-7" />
      </span>
      <h1 ref={headingRef} tabIndex={-1} className="mt-5 break-words text-[30px] font-semibold leading-[1.15] outline-none md:text-[40px]">
        {(instant ? texts.headingInstant : texts.heading)({ id: result.id })}
      </h1>
      <p className="mt-3 text-base leading-relaxed text-foreground/75 md:text-[17px]">{result.message}</p>
      <p className="mt-3 text-[15px] font-semibold tabular-nums">{facts}</p>
      {result.emailSentTo && <p className="mt-2 break-words text-[15px] text-foreground/75">{texts.emailSent({ email: result.emailSentTo })}</p>}

      <h2 className="mt-7 text-xl font-semibold">{texts.nextHeading}</h2>
      <ol className="mt-3.5 flex flex-col gap-3.5">
        {(instant ? texts.nextInstant : texts.next).map((point, index) => (
          <li key={point} className="flex items-start gap-3.5">
            <span aria-hidden className="flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-full bg-accent-soft text-sm font-bold text-accent-deep">
              {index + 1}
            </span>
            <span className="pt-1 text-[15px] leading-snug">{point}</span>
          </li>
        ))}
      </ol>

      {requestPath && requestUrl && (
        <div className="mt-6 rounded-2xl border border-black/8 bg-background/60 p-4 md:px-[18px]">
          <h2 className="booking-plain-heading text-base font-bold">{texts.linkHeading}</h2>
          <p className="mt-0.5 text-sm text-foreground/75">{texts.linkHint}</p>
          <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2.5">
            <a href={requestPath} className="min-w-[200px] flex-1 break-all text-[15px] text-accent-deep underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent">
              {requestUrl.host}
              {requestUrl.pathname}
            </a>
            <CopyLinkButton path={requestPath} label={texts.copyLink} variant="outline" size="sm" emphasis="strong" className={`min-h-11 ${outlineTone}`} />
          </div>
        </div>
      )}

      <div className="mt-6 flex flex-col gap-3 sm:flex-row sm:flex-wrap">
        {requestPath && (
          <Button href={requestPath} emphasis="strong" className={primaryTone}>
            {texts.openRequest}
          </Button>
        )}
        <Button variant="outline" onClick={onAnother} className={outlineTone}>
          {texts.another}
        </Button>
      </div>
    </section>
  );
}
