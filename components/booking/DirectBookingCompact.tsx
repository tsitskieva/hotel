"use client";

import { motion } from "motion/react";
import { siteConfig } from "@/config/site.config";
import { DirectBookingForm } from "@/components/booking/DirectBookingForm";
import { DirectBookingPhoto } from "@/components/booking/DirectBookingPhoto";
import { fadeUpVariants } from "@/components/landing/motionVariants";

/**
 * Компактный «Прямое бронирование» для внутренних страниц: фото-карточка шириной основного контента страницы (поля `px-6 md:px-12`
 * и `--container-width`, как у блока связи и блока гида; полный блок главной, наоборот, стоит в широком `.site-frame`), с тем же
 * `--photo-radius`, тем же фото и той же формой дат, что у полного блока главной (`DirectBooking`), но без трёх карточек преимуществ и без якоря `#booking`: кнопка
 * «Проверить даты» в шапке на этих страницах по-прежнему ведёт в каталог. Высота — по содержимому (надзаголовок, заголовок,
 * описание, форма); фото закрывает весь фрейм, затемнение держит читаемость текста. Календарь формы открывается за границы фрейма:
 * фото лежит в собственном слое с `overflow-hidden`, содержимое поверх него не обрезается.
 *
 * Тексты — `siteConfig.directBooking.compact`, подпись кнопки — `directBooking.submitLabel` (общая с главной). Даты, календарь,
 * проверки и переход в `/booking` — прежний механизм `DirectBookingForm`; провайдер даёт `CompactBooking`.
 */
export function DirectBookingCompact({ className = "" }: { className?: string }) {
  const { compact } = siteConfig.directBooking;

  return (
    <section aria-labelledby="direct-booking-compact-heading" className={`px-6 md:px-12 ${className}`}>
      <div className="relative isolate mx-auto max-w-[var(--container-width)] rounded-[var(--photo-radius)] bg-[var(--booking-base)] text-white">
        <div aria-hidden className="absolute inset-0 -z-10 overflow-hidden rounded-[inherit]">
          <DirectBookingPhoto />
          {/* Затемнение только для читаемости: до lg — ровнее по всему фрейму, с lg — слева (под текст) и снизу (под форму) */}
          <div className="absolute inset-0 bg-[linear-gradient(to_bottom,rgba(14,10,7,0.55)_0%,rgba(14,10,7,0.6)_100%)] lg:bg-[linear-gradient(to_right,rgba(14,10,7,0.62)_0%,rgba(14,10,7,0.4)_45%,rgba(14,10,7,0.05)_75%),linear-gradient(to_top,rgba(14,10,7,0.4)_0%,rgba(14,10,7,0)_60%)]" />
        </div>

        <div className="px-[var(--frame-inner)] py-6 md:py-8">
          <motion.div
            className="max-w-[44rem]"
            initial="hidden"
            whileInView="show"
            viewport={{ once: true, amount: 0.3 }}
          >
            <motion.p
              className="hero-glass-chip inline-flex items-center rounded-full px-4 py-2 text-xs uppercase tracking-[0.16em] md:text-sm"
              variants={fadeUpVariants}
              custom={0}
            >
              {compact.eyebrow}
            </motion.p>
            <motion.h2
              id="direct-booking-compact-heading"
              className="mt-3 break-words text-2xl font-semibold leading-[1.15] tracking-tight text-balance md:mt-4 md:text-4xl"
              variants={fadeUpVariants}
              custom={0.06}
            >
              {compact.heading}
            </motion.h2>
            <motion.p
              className="mt-2 max-w-xl text-base text-white/90 text-balance md:mt-3 md:text-lg md:leading-snug"
              variants={fadeUpVariants}
              custom={0.12}
            >
              {compact.subheading}
            </motion.p>
          </motion.div>

          {/* text-foreground возвращает обычный цвет текста: секция задаёт белый, а форма лежит на тёплой белой поверхности */}
          <div
            className="hero-form-shell mt-5 rounded-[1.75rem] p-2 text-foreground md:mt-6 md:p-3
              lg:[&_.hero-booking-card]:py-4 max-sm:[&_.hero-booking-card>button]:px-3 max-sm:[&_.hero-booking-card>button]:gap-1.5"
          >
            <DirectBookingForm />
          </div>
        </div>
      </div>
    </section>
  );
}
