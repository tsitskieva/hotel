"use client";

import { siteConfig } from "@/config/site.config";
import { DateCheckPanel } from "@/components/booking/DateCheckPanel";
import { useBookingAnchor } from "@/components/booking/bookingAnchor";

function ShieldIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      strokeLinecap="round"
      strokeLinejoin="round"
      className="w-3.5 h-3.5 shrink-0"
      aria-hidden
    >
      <path d="M12 3.5l7 2.5v5.5c0 4-2.9 7.3-7 8.5-4.1-1.2-7-4.5-7-8.5V6l7-2.5Z" />
      <path d="M9.2 12.2l2 2 3.6-3.8" />
    </svg>
  );
}

/**
 * Главный UI-элемент страницы. Внутри — та же полоса дат и гостей, что в hero на главной
 * и в секции прямого бронирования: отдельной реализации формы у каталога нет, состояние общее
 * (BookingProvider). Отличается только target: на этой странице полоса виджета живёт
 * в выезжающей панели, и запрос фокуса должен приходить именно сюда.
 *
 * Кнопка формы ведёт в /booking (задача 11): даты, гости и подборка каталога уходят адресом.
 *
 * id="booking" — цель кнопки «Проверить даты» в шапке: якорь у неё относительный, поэтому
 * со страницы каталога он никуда не уводит (см. Header.tsx, HeaderCtaFocusBridge.tsx, bookingAnchor.ts).
 */
export function RoomsSearch({ onSubmitSuccess }: { onSubmitSuccess: () => void }) {
  useBookingAnchor();

  return (
    <div id="booking" className="scroll-mt-[calc(var(--header-height)+16px)]">
      <DateCheckPanel
        variant="card"
        appearance="hero"
        target="rooms"
        submitLabel={siteConfig.directBooking.submitLabel}
        onSubmitSuccess={onSubmitSuccess}
      />

      <p className="mt-3 flex items-center gap-1.5 text-xs opacity-60">
        <ShieldIcon />
        {siteConfig.roomsPage.searchNote}
      </p>
    </div>
  );
}
