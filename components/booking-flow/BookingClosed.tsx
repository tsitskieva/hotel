"use client";

import { siteConfig } from "@/config/site.config";
import { HotelContactBlock } from "@/components/layout/ContactBlock";

const texts = siteConfig.booking.flow.closed;

/**
 * Вместо формы заявки, пока не опубликованы условия бронирования или согласие на обработку данных: соглашаться гостю не с чем. Системный
 * документ нельзя снять с публикации, поэтому такое бывает только до запуска. Сервер тоже не принимает заявку (lib/siteDocuments.ts).
 */
export function BookingClosed() {
  return (
    <div className="mt-6 min-[1080px]:mt-5">
      <h1 className="text-[32px] font-semibold leading-[1.1] md:text-[46px]">{texts.heading}</h1>
      <p className="mt-2.5 text-base text-foreground/75 md:max-w-[680px] md:text-lg">{texts.intro}</p>
      <HotelContactBlock heading={texts.contactHeading} description={texts.contactDescription} bare className="mt-8" />
    </div>
  );
}
