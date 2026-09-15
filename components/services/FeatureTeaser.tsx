"use client";

import Link from "next/link";
import { motion } from "motion/react";
import { CoverImage } from "@/components/layout/CoverImage";
import { sectionRiseVariants } from "@/components/landing/motionVariants";
import { ArrowRightIcon } from "@/components/services/ServiceIcons";
import type { ServicesPageSection } from "@/types";

type Props = NonNullable<ServicesPageSection["teaser"]>;

/**
 * Тизер крупной инфраструктуры отеля — SPA, ресторан, фитнес. Компонент не знает, что именно
 * рекламирует: всё приходит из данных. Акцентный текст здесь — accent-deep, а фон — accent-soft
 * на 45%, как у блока помощи рядом: обычный accent (и accent-deep на более плотном accent-soft)
 * не добирают контраста AA.
 */
export function FeatureTeaser({ eyebrow, heading, text, link, image }: Props) {
  return (
    <motion.section
      aria-labelledby="services-teaser-heading"
      variants={sectionRiseVariants}
      initial="hidden"
      whileInView="show"
      viewport={{ once: true, amount: 0.2 }}
      className="rounded-3xl overflow-hidden bg-accent-soft/45 flex flex-col lg:flex-row"
    >
      <div
        className={`flex flex-col justify-center px-6 py-8 md:px-10 md:py-10 lg:px-12 lg:py-12 ${
          image ? "lg:w-[42%]" : ""
        }`}
      >
        {eyebrow && <p className="uppercase tracking-wide text-sm text-accent-deep mb-2">{eyebrow}</p>}
        <h2 id="services-teaser-heading" className="text-3xl md:text-4xl font-semibold text-balance">
          {heading}
        </h2>
        {text && <p className="mt-3 text-base md:text-lg opacity-80 leading-relaxed max-w-md">{text}</p>}

        {link &&
          (link.href ? (
            <Link
              href={link.href}
              className="group mt-6 self-start inline-flex items-center gap-2 font-medium text-accent-deep
                hover:gap-3 transition-all rounded-sm
                focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-accent-deep"
            >
              {link.label}
              <ArrowRightIcon className="w-[18px] h-[18px]" />
            </Link>
          ) : (
            /* Страницы пока нет: текст без href, фокуса и hover — не фиктивная ссылка "#". */
            <span className="mt-6 self-start inline-flex items-center gap-2 font-medium text-accent-deep">
              {link.label}
              <ArrowRightIcon className="w-[18px] h-[18px]" />
            </span>
          ))}
      </div>

      {image && (
        <div className="relative aspect-[3/2] md:aspect-[16/9] lg:aspect-auto lg:flex-1 lg:min-h-[22rem]">
          <CoverImage image={image} sizes="(min-width: 1024px) 58vw, 100vw" />
        </div>
      )}
    </motion.section>
  );
}
