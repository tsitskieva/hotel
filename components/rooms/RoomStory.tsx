"use client";

import { motion } from "motion/react";
import { DateCheckPanel } from "@/components/booking/DateCheckPanel";
import { useOpenBooking } from "@/components/booking/useOpenBooking";
import { siteConfig } from "@/config/site.config";
import { fadeUpVariants } from "@/components/landing/motionVariants";
import { useBookingAnchor } from "@/components/booking/bookingAnchor";
import type { ResolvedRoom } from "@/types";

/* Правая колонка держит id="booking" — цель кнопки "Проверить даты" в шапке и якорей на других
   страницах (см. Header.tsx, bookingAnchor.ts, футер, RoomOptionList.tsx). Sticky ограничен этой grid-строкой:
   родитель выше правой колонки задаёт высоту, sticky "отпускает" на её нижней границе.

   lg:min-h на левой колонке — без него высота строки грида равна высоте самого виджета (текст
   короче формы бронирования), и sticky физически некуда "ехать": позиция линейно повторяет
   скролл вместо того, чтобы задержаться. Запас даёт видимый эффект, не растягивая секцию
   на всю страницу. */
export function RoomStory({ room }: { room: ResolvedRoom }) {
  useBookingAnchor();
  // Короткая форма дат: страница номера передаёт в /booking его категорию (подсветка, счётчик 0)
  const openBooking = useOpenBooking(room.id);

  return (
    <section className="grid grid-cols-1 lg:grid-cols-[1.2fr_1fr] gap-10 lg:gap-14 items-start mb-16 md:mb-24">
      <motion.div
        variants={fadeUpVariants}
        initial="hidden"
        whileInView="show"
        viewport={{ once: true, amount: 0.3 }}
        className="max-w-[600px] lg:min-h-[620px]"
      >
        <p className="uppercase tracking-wide text-sm text-accent mb-2">{room.name}</p>
        {/* Тексты необязательны у категории из админки: пустые абзацы не выводятся */}
        {room.storyHeading && <h2 className="text-2xl md:text-3xl font-semibold mb-4">{room.storyHeading}</h2>}
        {room.longDescription && <p className="opacity-80 leading-relaxed mb-4">{room.longDescription}</p>}
        {room.additionalNote && <p className="opacity-70 leading-relaxed">{room.additionalNote}</p>}
      </motion.div>

      <div id="booking" className="lg:sticky lg:top-[calc(var(--header-height)+24px)] lg:self-start">
        <DateCheckPanel
          variant="card"
          target="section"
          narrow
          submitLabel={siteConfig.directBooking.submitLabel}
          onSubmitSuccess={openBooking}
        />
      </div>
    </section>
  );
}
