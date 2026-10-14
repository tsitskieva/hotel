"use client";

import type { ReactNode } from "react";
import { siteConfig } from "@/config/site.config";
import { Button } from "@/components/ui/Button";
import { guestsGenitiveLabel } from "@/components/booking/formatting";
import { useHotelContact } from "@/components/booking/HotelContactText";

/**
 * Гостей больше, чем помещается в любой номер. Не тупик: гость видит, сколько помещается в
 * номер, что группе нужно несколько номеров, и прямой способ связаться с отелем.
 *
 * Несколько номеров одной заявкой сайт пока не принимает (задача 11). Когда начнёт — меняется
 * только действие (`action`) и строка о приёме группы в конфиге (`group.byPhone`), а заголовок,
 * вместимость и раскладка блока остаются.
 */
export function GroupStayNotice({
  guests,
  capacity,
  showHeading = true,
  onChangeGuests,
  action,
}: {
  guests: number;
  /** Сколько гостей помещается в самый вместительный номер в продаже */
  capacity: number;
  /** Над блоком уже стоит заголовок с той же причиной — свой не нужен */
  showHeading?: boolean;
  onChangeGuests?: () => void;
  /** Главное действие блока. По умолчанию — позвонить или написать в отель */
  action?: ReactNode;
}) {
  const texts = siteConfig.booking.unavailable.group;
  const contact = useHotelContact();
  const lead = contact?.kind === "email" ? texts.byEmail : texts.byPhone;

  const contactAction = contact ? (
    <Button href={contact.href} size="sm">
      {(contact.kind === "phone" ? texts.callAction : texts.writeAction).replace(/\{phone\}|\{email\}/, contact.label)}
    </Button>
  ) : null;

  return (
    <div className="rounded-2xl border border-black/10 bg-accent-soft/40 px-5 py-5 md:px-6" role="status">
      {showHeading && (
        <p className="font-sans! text-lg font-semibold leading-snug">
          {texts.heading({ guestsLabel: guestsGenitiveLabel(guests) })}
        </p>
      )}
      <p className={`${showHeading ? "mt-2" : ""} text-sm leading-relaxed text-foreground/80 max-w-[560px]`}>
        {texts.capacity({ guestsLabel: guestsGenitiveLabel(capacity) })} {contact ? lead : null}
      </p>
      <div className="mt-4 flex flex-wrap items-center gap-3">
        {action ?? contactAction}
        {onChangeGuests && (
          <Button size="sm" variant="outline" onClick={onChangeGuests}>
            {siteConfig.booking.cta.changeGuests}
          </Button>
        )}
      </div>
    </div>
  );
}
