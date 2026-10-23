"use client";

import { motion } from "motion/react";
import { siteConfig } from "@/config/site.config";
import { DirectBookingForm } from "@/components/booking/DirectBookingForm";
import { fadeUpVariants } from "@/components/landing/motionVariants";
import { BookingBenefitIcon } from "@/components/landing/HeroIcons";
import { useBookingAnchor } from "@/components/booking/bookingAnchor";

/**
 * «Прямое бронирование»: фото-фрейм в той же колонке, что Hero (`.site-frame`, `--photo-radius`), поверх фона —
 * стеклянный тег, заголовок с описанием, три стеклянные карточки и форма дат на тёплой белой поверхности в стеклянной
 * оболочке. Фон — две отдельные картинки (`<picture>`): горизонтальная с lg, портретная ниже; браузер грузит одну.
 * Фото лежит в собственном слое с `overflow-hidden`, содержимое поверх него не обрезается — календарь формы
 * открывается за границы фрейма. Секция растёт по содержимому; на телефоне фото уходит в тёмную тёплую базу фрейма
 * под нижним содержимым. Светлый отступ снизу отделяет фрейм от футера, сверху его даёт нижний отступ FAQ.
 */
export function DirectBooking() {
  const { directBooking } = siteConfig;
  useBookingAnchor();

  return (
    <section id="booking" className="site-frame pb-12 md:pb-16">
      <div className="relative isolate rounded-[var(--photo-radius)] bg-[var(--booking-base)] text-white">
        <div aria-hidden className="absolute inset-0 -z-10 overflow-hidden rounded-[inherit]">
          {/* До lg фото занимает верхние 40rem фрейма (портретная картинка) и плавно уходит в тёмную базу под нижним
              содержимым; с lg оно закрывает весь фрейм. Верхняя часть содержимого начинается ниже (pt-44…), поэтому окно с городом
              и лампа остаются открытыми над заголовком. */}
          <div className="absolute inset-x-0 top-0 h-[40rem] [mask-image:linear-gradient(to_bottom,#000_60%,transparent)] lg:inset-0 lg:h-auto lg:[mask-image:none]">
            <picture>
              <source media="(min-width: 1024px)" srcSet="/images/booking/direct-booking-desktop.webp" />
              {/* Обычный <img> внутри <picture>: next/image не выбирает файл по ширине окна */}
              <img
                src="/images/booking/direct-booking-mobile.webp"
                alt=""
                loading="lazy"
                decoding="async"
                className="absolute inset-0 h-full w-full object-cover object-[75%_center] lg:object-[70%_center]"
              />
            </picture>
            {/* Затемнение только для читаемости: до lg — под заголовок и карточки, с lg — слева (под текст) и снизу (под карточки и форму) */}
            <div className="absolute inset-0 bg-[linear-gradient(to_bottom,rgba(14,10,7,0.1)_0%,rgba(14,10,7,0.1)_22%,rgba(14,10,7,0.5)_45%,rgba(14,10,7,0.6)_100%)] lg:bg-[linear-gradient(to_right,rgba(14,10,7,0.5)_0%,rgba(14,10,7,0.3)_38%,rgba(14,10,7,0)_66%),linear-gradient(to_top,rgba(14,10,7,0.5)_0%,rgba(14,10,7,0.2)_40%,rgba(14,10,7,0)_70%)]" />
          </div>
        </div>

        <div className="px-[var(--frame-inner)] pb-8 pt-28 md:pb-10 md:pt-40 lg:py-8">
          <motion.div
            className="max-w-[40rem]"
            initial="hidden"
            whileInView="show"
            viewport={{ once: true, amount: 0.3 }}
          >
            <motion.p
              className="hero-glass-chip inline-flex items-center rounded-full px-4 py-2 text-xs uppercase tracking-[0.16em] md:text-sm"
              variants={fadeUpVariants}
              custom={0}
            >
              {directBooking.eyebrow}
            </motion.p>

            <motion.h2
              className="mt-3 whitespace-pre-line text-3xl font-semibold leading-[1.1] tracking-tight text-balance lg:[text-wrap:wrap] md:mt-4 md:text-[clamp(2.25rem,1rem+2.4vw,3.25rem)]"
              variants={fadeUpVariants}
              custom={0.06}
            >
              {directBooking.heading}
            </motion.h2>

            <motion.p
              className="mt-3 max-w-xl text-base text-white/90 text-balance md:mt-4 md:text-lg md:leading-snug"
              variants={fadeUpVariants}
              custom={0.12}
            >
              {directBooking.subheading}
            </motion.p>
          </motion.div>

          <motion.ul
            /* Три колонки только с lg: на планшете описания ломаются по одному-два слова — там столбик, значок слева */
            className="mt-6 grid grid-cols-1 gap-3 md:mt-8 lg:mt-6 lg:max-w-[58rem] lg:grid-cols-3 lg:gap-4"
            initial="hidden"
            whileInView="show"
            viewport={{ once: true, amount: 0.2 }}
          >
            {directBooking.highlights.map((highlight, index) => (
              <motion.li
                key={highlight.title}
                className="hero-glass-card flex items-start gap-4 rounded-[1.25rem] p-4 lg:min-w-0 lg:flex-col lg:gap-2.5 lg:p-4"
                variants={fadeUpVariants}
                custom={index * 0.08}
              >
                <span
                  aria-hidden
                  className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-white/40 bg-white/10 text-white/95 lg:h-8 lg:w-8 lg:rounded-none lg:border-0 lg:bg-transparent"
                >
                  <BookingBenefitIcon index={index} className="h-[1.375rem] w-[1.375rem] lg:h-7 lg:w-7" />
                </span>
                <div className="min-w-0">
                  <h3 className="text-lg font-semibold leading-snug">{highlight.title}</h3>
                  <p className="mt-1 text-sm leading-snug text-white/85 md:text-base md:leading-snug">{highlight.description}</p>
                </div>
              </motion.li>
            ))}
          </motion.ul>

          {/* text-foreground возвращает обычный цвет текста: секция задаёт белый, а форма лежит на тёплой белой поверхности.
              Оболочка — одна стеклянная рамка вокруг формы, как у Hero (там она выступает за край фото, здесь целиком внутри). */}
          <div
            id="booking-form"
            className="hero-form-shell mt-4 rounded-[1.75rem] p-2 text-foreground scroll-mt-[calc(var(--header-height)+24px)] md:mt-5 md:p-3 lg:mt-4
              lg:[&_.hero-booking-card]:py-4 max-sm:[&_.hero-booking-card>button]:px-3 max-sm:[&_.hero-booking-card>button]:gap-1.5"
          >
            <DirectBookingForm />
          </div>
        </div>
      </div>
    </section>
  );
}
