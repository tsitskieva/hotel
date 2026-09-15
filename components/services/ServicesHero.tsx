"use client";

import { motion } from "motion/react";
import { CoverImage } from "@/components/layout/CoverImage";
import { fadeUpVariants } from "@/components/landing/motionVariants";
import type { ServicesPageSection } from "@/types";

type Props = NonNullable<ServicesPageSection["hero"]>;

/**
 * Первый экран страницы услуг: текст ≈40% / фото ≈60% (с xl; на lg — 50/50, иначе колонка текста
 * уже ~350px и абзац вырастает до 6 строк). Фото — LCP страницы, поэтому грузится
 * сразу. Без фото текст занимает контейнер, без пустой правой колонки.
 */
export function ServicesHero({ eyebrow, heading, text, image }: Props) {
  return (
    <section
      aria-labelledby="services-hero-heading"
      className={`mt-6 md:mt-8 grid grid-cols-1 gap-8 lg:gap-14 lg:items-center ${
        image ? "lg:grid-cols-2 xl:grid-cols-[2fr_3fr]" : ""
      }`}
    >
      <motion.div initial="hidden" animate="show" variants={fadeUpVariants} custom={0.05}>
        {eyebrow && <p className="uppercase tracking-wide text-sm text-accent mb-3">{eyebrow}</p>}
        <h1
          id="services-hero-heading"
          className="text-4xl md:text-5xl font-semibold leading-[1.1] text-balance break-words"
        >
          {heading}
        </h1>
        {text && <p className="mt-5 text-base md:text-lg lg:text-base xl:text-lg opacity-75 leading-relaxed max-w-[34rem]">{text}</p>}
      </motion.div>

      {image && (
        /* Без анимации появления: это LCP, скрывать его до гидрации нельзя. */
        <div className="relative aspect-[4/3] md:aspect-[16/10] lg:aspect-[3/2] rounded-2xl overflow-hidden">
          <CoverImage
            image={image}
            eager
            sizes="(min-width: 1280px) 760px, (min-width: 1024px) 50vw, 100vw"
          />
        </div>
      )}
    </section>
  );
}
