"use client";

import Link from "next/link";
import { motion } from "motion/react";
import { CoverImage } from "@/components/layout/CoverImage";
import { fadeUpVariants } from "@/components/landing/motionVariants";
import { ArrowRightIcon } from "@/components/services/ServiceIcons";
import type { ServicesPageSection } from "@/types";

type Props = NonNullable<ServicesPageSection["bookingCta"]>;

/**
 * Финальный призыв перед футером: full-bleed, слева заливка accent-deep (та же, что у секции
 * прямого бронирования на главной), справа фото на половину экрана. Текст стоит в общем
 * контейнере сайта, поэтому его левый край совпадает с остальными секциями.
 *
 * Якоря #booking здесь нет намеренно: полосы дат в этом блоке нет, и кнопка шапки
 * «Проверить даты» не должна вести сюда (см. bookingAnchor.ts).
 */
export function BookingCta({ eyebrow, heading, text, button, image }: Props) {
  return (
    <section
      aria-labelledby="services-booking-cta-heading"
      className="relative overflow-hidden bg-accent-deep text-background"
    >
      <div className="px-6 md:px-12">
        <motion.div
          variants={fadeUpVariants}
          initial="hidden"
          whileInView="show"
          viewport={{ once: true, amount: 0.4 }}
          className="max-w-[var(--container-width)] mx-auto"
        >
          <div
            className={`py-14 md:py-20 flex flex-col justify-center ${
              image ? "lg:w-1/2 lg:pr-14 lg:min-h-[28rem]" : "max-w-2xl"
            }`}
          >
            {eyebrow && <p className="uppercase tracking-wide text-sm text-background mb-3">{eyebrow}</p>}
            <h2
              id="services-booking-cta-heading"
              className="text-3xl md:text-5xl font-semibold leading-[1.15] text-balance"
            >
              {heading}
            </h2>
            {text && <p className="mt-4 text-base md:text-lg text-background max-w-md">{text}</p>}
            <Link
              href={button.href}
              className="mt-8 self-start inline-flex items-center gap-2 min-h-12 rounded-xl bg-card text-accent-deep
                px-6 py-3 text-base font-semibold hover:bg-background transition
                focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-background"
            >
              {button.label}
              <ArrowRightIcon className="w-[18px] h-[18px]" />
            </Link>
          </div>
        </motion.div>
      </div>

      {image && (
        <div className="relative aspect-[4/3] md:aspect-[16/9] lg:aspect-auto lg:absolute lg:inset-y-0 lg:right-0 lg:w-1/2">
          <CoverImage image={image} sizes="(min-width: 1024px) 50vw, 100vw" />
        </div>
      )}
    </section>
  );
}
