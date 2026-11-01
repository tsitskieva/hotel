"use client";

import { siteConfig } from "@/config/site.config";
import { DateCheckPanel } from "@/components/booking/DateCheckPanel";

/**
 * Главный UI-элемент страницы. Внутри — та же полоса дат и гостей, что в hero на главной
 * и в секции прямого бронирования: отдельной реализации формы у каталога нет, состояние общее
 * (BookingProvider). Отличается только target: на этой странице полоса виджета живёт
 * в выезжающей панели, и запрос фокуса должен приходить именно сюда.
 *
 * Кнопка формы ведёт в /booking (задача 11): даты, гости и подборка каталога уходят адресом.
 * Поясняющую подпись под карточкой выводит сама форма (`BookingFormNote` внутри `DateCheckPanel`).
 *
 * id="booking" — якорь формы дат на странице.
 */
export function RoomsSearch({ onSubmitSuccess }: { onSubmitSuccess: () => void }) {

  return (
    <div id="booking" className="scroll-mt-[calc(var(--header-height)+16px)]">
      <DateCheckPanel
        variant="card"
        appearance="hero"
        target="rooms"
        submitLabel={siteConfig.directBooking.submitLabel}
        onSubmitSuccess={onSubmitSuccess}
      />
    </div>
  );
}
