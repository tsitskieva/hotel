"use client";

import Image from "next/image";
import { useRef } from "react";
import { motion, useReducedMotion, useScroll, useTransform } from "motion/react";
import { siteConfig } from "@/config/site.config";
import { DateCheckPanel } from "@/components/booking/DateCheckPanel";
import { useOpenBooking } from "@/components/booking/useOpenBooking";
import { HeroPinIcon, HeroTrustIcon } from "@/components/landing/HeroIcons";

/**
 * Первый экран главной. Фото — самостоятельный блок со скруглениями в той же колонке (.site-frame),
 * что и фрейм шапки: боковые границы совпадают при любой ширине. Текст отступает от края фото на
 * --frame-inner, как логотип от края фрейма, поэтому левые края логотипа и H1 стоят на одной линии.
 *
 * Форма дат лежит в потоке после фото и поднята на --hero-form-overlap, то есть пересекает его нижний
 * край: ниже неё остаётся место в потоке, следующая секция её не перекрывает. Фото обрезает только
 * свои слои (изображение и стеклянную оболочку за формой); сама форма, календарь и фокус стоят вне
 * блока с overflow: hidden и не обрезаются.
 */
export function Hero() {
  const heroRef = useRef<HTMLDivElement>(null);
  const prefersReducedMotion = useReducedMotion();
  const openBooking = useOpenBooking();
  const { scrollYProgress } = useScroll({ target: heroRef, offset: ["start start", "end start"] });
  const imageY = useTransform(scrollYProgress, [0, 1], [0, prefersReducedMotion ? 0 : 40]);
  const recedeOpacity = useTransform(scrollYProgress, [0, 1], [0, prefersReducedMotion ? 0 : 0.16]);

  return (
    <section className="hero-section relative">
      <div className="site-frame">
        <div
          ref={heroRef}
          className="hero-photo relative isolate flex flex-col overflow-hidden rounded-[var(--photo-radius)] bg-surface-warm text-white"
        >
          {/* Изображение выше блока на величину сдвига при прокрутке: иначе сверху открывалась бы полоса фона */}
          <motion.div className="absolute inset-x-0 -top-10 bottom-0" style={{ y: imageY }}>
            <Image
              src={siteConfig.hero.image}
              alt={siteConfig.business.name}
              fill
              priority
              unoptimized
              className="object-cover object-[62%_center] hero-kenburns"
            />
          </motion.div>
          <div className="absolute inset-0 bg-[linear-gradient(to_right,rgba(14,10,7,0.66)_0%,rgba(14,10,7,0.46)_36%,rgba(14,10,7,0.12)_66%,rgba(14,10,7,0)_100%)] max-lg:bg-[linear-gradient(to_right,rgba(14,10,7,0.62)_0%,rgba(14,10,7,0.5)_60%,rgba(14,10,7,0.3)_100%)] max-md:bg-[linear-gradient(to_bottom,rgba(14,10,7,0.52)_0%,rgba(14,10,7,0.42)_55%,rgba(14,10,7,0.22)_100%)]" />
          <motion.div className="absolute inset-0 bg-black pointer-events-none" style={{ opacity: recedeOpacity }} />

          {/* Стеклянная оболочка за формой: выступает на 20px сверху и по бокам, виден только внутри фото
              (обрезается его нижним краем), клики не перехватывает */}
          <div
            aria-hidden
            className="hero-form-shell pointer-events-none absolute bottom-0 left-1/2 -translate-x-1/2 rounded-t-[1.75rem] border-b-0 w-[calc(var(--hero-form-w)+2.5rem)] h-[calc(var(--hero-form-overlap)+1.25rem)]"
          />

          {/* Нижний отступ освобождает место под часть формы, лежащую на фото */}
          <div className="relative flex flex-1 flex-col justify-center px-[var(--frame-inner)] pt-12 pb-[calc(var(--hero-form-overlap)+2.5rem)] md:pt-14">
            <div className="max-w-[44rem]">
              <p className="mb-3 flex items-center gap-2 text-sm uppercase tracking-[0.16em] opacity-90 md:mb-4 md:text-[0.9375rem]">
                <HeroPinIcon className="h-[1.125rem] w-[1.125rem]" />
                {siteConfig.hero.locationBadge}
              </p>
              <h1 className="mb-4 text-[clamp(2rem,1.2rem+3.4vw,4rem)] font-semibold leading-[1.08] tracking-tight whitespace-pre-line md:mb-5">
                {siteConfig.hero.headline}
              </h1>
              <p className="max-w-xl text-base opacity-90 md:text-xl md:leading-relaxed">{siteConfig.hero.subheadline}</p>
            </div>
            {/* Преимущества — не кнопки: обычный список без hover, курсора-руки и фокуса.
                От lg — одна строка без переноса (четыре плашки занимают ~750px при ≥ 880px свободных).
                Ниже — сетка 2×2 с плашками одной ширины; если колонка уже ~214px и подписи не
                помещаются (узкий телефон), список переходит в один столбец. Решает ширина самого блока,
                а не окна, поэтому раскладка не зависит от числа плашек и длины подписей в отдельной строке. */}
            <div className="@container mt-6 md:mt-8">
              <ul className="grid grid-cols-1 gap-2.5 text-sm @min-[27.5rem]:grid-cols-2 md:gap-3 md:text-base lg:flex lg:flex-nowrap">
                {siteConfig.hero.trustItems.map((item, index) => (
                  <li
                    key={item}
                    className="hero-glass-chip flex min-w-0 max-w-full items-center justify-self-start gap-2 rounded-full py-2 pl-3.5 pr-4 md:py-2.5 md:pl-4 md:pr-5 lg:shrink-0 lg:whitespace-nowrap"
                  >
                    <HeroTrustIcon index={index} className="h-5 w-5" />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </div>

        <div id="booking-panel" className="relative z-10 mx-auto -mt-[var(--hero-form-overlap)] w-[var(--hero-form-w)]">
          <DateCheckPanel
            variant="card"
            appearance="hero"
            target="hero"
            submitLabel={siteConfig.directBooking.submitLabel}
            onSubmitSuccess={openBooking}
          />
        </div>
      </div>
    </section>
  );
}
