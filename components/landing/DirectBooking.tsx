"use client";

import { motion } from "motion/react";
import { siteConfig } from "@/config/site.config";
import { DirectBookingForm } from "@/components/booking/DirectBookingForm";
import { fadeUpVariants } from "@/components/landing/motionVariants";
import { useBookingAnchor } from "@/components/booking/bookingAnchor";

export function DirectBooking() {
  const { directBooking } = siteConfig;
  useBookingAnchor();

  return (
    <section
      id="booking"
      className="bg-[linear-gradient(to_bottom,var(--accent-deep),var(--accent-deep-end))] text-background
        px-6 md:px-12 pt-16 md:pt-[100px] pb-16 md:pb-[90px]"
    >
      <div className="max-w-[var(--container-width)] mx-auto">
        <motion.div
          className="text-left md:text-center"
          initial="hidden"
          whileInView="show"
          viewport={{ once: true, amount: 0.3 }}
        >
          <motion.p
            className="uppercase tracking-wide text-sm text-background/70"
            variants={fadeUpVariants}
            custom={0}
          >
            {directBooking.eyebrow}
          </motion.p>

          <motion.h2
            className="mt-4 md:mt-[18px] text-3xl md:text-5xl font-semibold leading-[1.15]
              text-balance max-w-[880px] md:mx-auto"
            variants={fadeUpVariants}
            custom={0.06}
          >
            {directBooking.heading}
          </motion.h2>

          <motion.p
            className="mt-4 md:mt-[22px] text-base md:text-lg text-background/80 text-balance max-w-[680px] md:mx-auto"
            variants={fadeUpVariants}
            custom={0.12}
          >
            {directBooking.subheading}
          </motion.p>
        </motion.div>

        <motion.div
          /* Три колонки только с lg: на планшете (768–1023) описания
             ломаются по одному-два слова в строку — там вертикальный список. */
          className="mt-10 md:mt-[56px] grid grid-cols-1 lg:grid-cols-3"
          initial="hidden"
          whileInView="show"
          viewport={{ once: true, amount: 0.2 }}
        >
          {directBooking.highlights.map((highlight, index) => (
            <motion.div
              key={highlight.number}
              className={`flex items-start gap-4 md:gap-5 lg:gap-4 xl:gap-5
                ${
                  index > 0
                    ? "border-t border-background/15 pt-7 lg:border-t-0 lg:border-l lg:pt-0 lg:pl-7 xl:pl-10"
                    : ""
                }
                ${index < directBooking.highlights.length - 1 ? "pb-7 lg:pb-0 lg:pr-7 xl:pr-10" : ""}`}
              variants={fadeUpVariants}
              custom={index * 0.08}
            >
              <span
                className="font-heading text-4xl md:text-5xl leading-none text-background/85 shrink-0"
                aria-hidden
              >
                {highlight.number}
              </span>
              <div>
                <h3 className="text-lg md:text-xl font-semibold">{highlight.title}</h3>
                <p className="mt-2 text-sm md:text-base text-background/75 leading-relaxed">
                  {highlight.description}
                </p>
              </div>
            </motion.div>
          ))}
        </motion.div>

        {/* text-foreground возвращает обычный цвет текста: секция задаёт молочный
            text-background, а формы внутри лежат на светлых карточках. */}
        <div
          id="booking-form"
          className="mt-10 md:mt-[46px] text-foreground scroll-mt-[calc(var(--header-height)+24px)]"
        >
          <DirectBookingForm />
        </div>
      </div>
    </section>
  );
}
