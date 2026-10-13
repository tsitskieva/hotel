"use client";

import { motion } from "motion/react";
import { CoverImage } from "@/components/layout/CoverImage";
import { fadeUpVariants, sectionRiseVariants } from "@/components/landing/motionVariants";
import { ArrowRightIcon } from "@/components/services/ServiceIcons";
import { Button } from "@/components/ui/Button";
import type { ExpandedPromo } from "@/lib/expandedServices";
import { EXPANDED_INTRO_DEFAULT, type ExpandedIntro } from "@/lib/serviceExpanded";

/** Системная подпись ссылки промо на страницу услуги */
const MORE_LABEL = "Подробнее";

/**
 * Промо расширенных услуг на странице «Услуги» (C8): после «Ещё для вашего комфорта», перед «Не
 * нашли нужную услугу?». Данные — lib/expandedServices.ts (те же правила, что у страницы услуги).
 * Нет промо — секции нет. Одно — один блок без общего заголовка; два-три — общий заголовок
 * (надзаголовок и заголовок задаёт владелец один раз для всех) и блоки по порядку владельца.
 *
 * Раскладка автоматическая, по месту в порядке: на широком экране нечётные (1-й, 3-й) — текст
 * слева, фото справа, чётный — наоборот; фото крупнее текста (≈57/43). Заголовок рассчитан на две
 * строки, текст — на две-три, но длиннее можно: содержимое не обрезается. На телефоне и планшете
 * всегда фото → надзаголовок → заголовок → текст → «Подробнее», блоки друг под другом. Порядок в разметке совпадает с телефонным,
 * чтение с экрана его не зависит от ширины. Акцентный мелкий текст — accent-deep (контраст AA).
 */
export function ExpandedPromos({ promos, intro = EXPANDED_INTRO_DEFAULT }: { promos: ExpandedPromo[]; intro?: ExpandedIntro }) {
  if (promos.length === 0) return null;
  if (promos.length === 1) return <PromoBlock promo={promos[0]!} index={0} level="h2" />;

  return (
    <section aria-labelledby="services-expanded-heading" className="flex flex-col gap-5 md:gap-6">
      <motion.div variants={fadeUpVariants} initial="hidden" whileInView="show" viewport={{ once: true, amount: 0.6 }} className="max-w-2xl">
        {intro.label && <p className="uppercase tracking-wide text-sm text-accent-deep mb-2">{intro.label}</p>}
        <h2 id="services-expanded-heading" className="text-3xl md:text-4xl font-semibold text-balance break-words">
          {intro.heading}
        </h2>
      </motion.div>
      {promos.map((promo, index) => (
        <PromoBlock key={promo.slug} promo={promo} index={index} level="h3" />
      ))}
    </section>
  );
}

function PromoBlock({ promo, index, level }: { promo: ExpandedPromo; index: number; level: "h2" | "h3" }) {
  const Heading = level;
  const headingId = `services-expanded-${promo.slug}`;
  // 1-й и 3-й: текст слева, фото справа; 2-й: фото слева. Фото в разметке первым (телефонный порядок)
  const imageRight = index % 2 === 0;
  const Wrapper = level === "h2" ? motion.section : motion.article;

  return (
    <Wrapper
      aria-labelledby={headingId}
      variants={sectionRiseVariants}
      initial="hidden"
      whileInView="show"
      viewport={{ once: true, amount: 0.2 }}
      className={`flex flex-col overflow-hidden rounded-3xl bg-accent-soft/45 ${imageRight ? "lg:flex-row-reverse" : "lg:flex-row"}`}
    >
      {/* Фото крупнее текста (≈57% / 43%); высоту на lg задаёт текст, но не ниже минимума */}
      <div className="relative aspect-[3/2] md:aspect-[16/9] lg:aspect-auto lg:min-h-[16rem] lg:w-[57%]">
        <CoverImage image={promo.image} sizes="(min-width: 1280px) 680px, (min-width: 1024px) 57vw, 100vw" />
      </div>
      <div className="flex min-w-0 flex-col justify-center px-6 py-6 md:px-8 md:py-7 lg:flex-1 lg:px-10 lg:py-8">
        {promo.label && <p className="mb-2 break-words text-xs uppercase tracking-wide text-accent-deep md:text-sm">{promo.label}</p>}
        <Heading id={headingId} className="text-2xl font-semibold leading-tight text-balance break-words md:text-[1.75rem] lg:text-3xl">
          {promo.title}
        </Heading>
        <p className="mt-3 max-w-md whitespace-pre-line break-words text-base leading-relaxed opacity-80">{promo.teaser}</p>
        <Button href={promo.href} size="sm" className="mt-5 self-start">
          {MORE_LABEL}
          <span className="sr-only">: {promo.title}</span>
          <ArrowRightIcon className="h-[18px] w-[18px]" />
        </Button>
      </div>
    </Wrapper>
  );
}
