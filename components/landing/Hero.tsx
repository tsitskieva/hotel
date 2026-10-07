"use client";

import Image from "next/image";
import { useRef } from "react";
import { motion, useReducedMotion, useScroll, useTransform } from "motion/react";
import { siteConfig } from "@/config/site.config";
import { useBooking } from "@/components/booking/BookingProvider";
import { DateCheckPanel } from "@/components/booking/DateCheckPanel";

export function Hero() {
  const heroRef = useRef<HTMLElement>(null);
  const prefersReducedMotion = useReducedMotion();
  const { checkIn, checkOut, party, setStep, goToBooking } = useBooking();

  /* Даты остаются в адресе, чтобы ссылкой на подобранные даты можно было
     поделиться. replaceState вместо router — состояние уже в провайдере,
     перерисовывать страницу ради адресной строки незачем. */
  function shareDatesInUrl() {
    const params = new URLSearchParams(window.location.search);
    if (checkIn) params.set("checkIn", checkIn);
    if (checkOut) params.set("checkOut", checkOut);
    // Гости — только если гость их выбрал; иначе в адресе одни даты
    if (party) {
      params.set("adults", String(party.adults));
      params.set("children", String(party.children));
    } else {
      params.delete("adults");
      params.delete("children");
    }
    window.history.replaceState(null, "", `${window.location.pathname}?${params}#booking`);
  }
  const { scrollYProgress } = useScroll({ target: heroRef, offset: ["start start", "end start"] });
  const imageY = useTransform(scrollYProgress, [0, 1], [0, prefersReducedMotion ? 0 : 40]);
  const recedeOpacity = useTransform(scrollYProgress, [0, 1], [0, prefersReducedMotion ? 0 : 0.16]);

  /* Разделитель — левый край самого пункта (псевдоэлемент), а не отдельный элемент между
     пунктами: при переносе он всегда идёт вместе со своим пунктом. Ряд сдвинут влево ровно на
     ширину этого отступа, а обёртка обрезает выступ, поэтому у пункта, который оказался первым
     в строке, разделитель уходит за край и не виден. Ни в конце строки, ни в начале новой он
     не остаётся — при любом числе и длине пунктов. Расстояния прежние: 12px + 1px + 12px.
     На телефоне (ниже md — там Hero и меняет размеры) остаются первые два пункта по порядку
     из данных; остальные скрыты display:none и из строки выпадают вместе со своим разделителем. */
  const trustNodes = siteConfig.hero.trustItems.map((item, index) => (
    <span
      key={item}
      className={`relative inline-flex items-center gap-1.5 pl-[calc(1.5rem+1px)]
        before:absolute before:left-3 before:top-1/2 before:h-3.5 before:w-px
        before:-translate-y-1/2 before:bg-white/30${index >= 2 ? " max-md:hidden" : ""}`}
    >
      {index === 0 && <span aria-hidden>★</span>}
      {item}
    </span>
  ));

  return (
    <section ref={heroRef} className="relative hero-viewport overflow-hidden flex flex-col">
      <motion.div className="absolute inset-0" style={{ y: imageY }}>
        <Image
          src={siteConfig.hero.image}
          alt={siteConfig.business.name}
          fill
          priority
          unoptimized
          className="object-cover hero-kenburns"
        />
      </motion.div>
      <div className="absolute inset-0 bg-[linear-gradient(to_right,rgba(10,8,6,0.82)_0%,rgba(10,8,6,0.55)_38%,rgba(10,8,6,0.18)_68%,rgba(10,8,6,0)_100%)]" />
      <motion.div className="absolute inset-0 bg-black pointer-events-none" style={{ opacity: recedeOpacity }} />

      {/* На телефоне текст стоит внизу, вплотную к панели дат (отступ pb-6 — как боковые поля),
          а свободное место остаётся фото. С md текст по центру, как было. */}
      <div className="relative flex-1 flex items-center max-md:items-end max-md:pb-6 pt-[var(--header-height)] text-white px-6 md:px-12">
        <div className="max-w-[var(--container-width)] mx-auto w-full">
          <div className="max-w-xl">
            <p className="uppercase tracking-wide text-sm md:text-base opacity-90 mb-2 md:mb-3">
              {siteConfig.hero.locationBadge}
            </p>
            <h1 className="text-3xl md:text-5xl font-semibold leading-tight mb-3 md:mb-4 whitespace-pre-line">
              {siteConfig.hero.headline}
            </h1>
            <p className="text-base md:text-xl opacity-90 max-md:hidden">{siteConfig.hero.subheadline}</p>
            <div className="mt-4 md:mt-6 overflow-hidden text-sm md:text-base opacity-90">
              <div className="-ml-[calc(1.5rem+1px)] flex flex-wrap items-center gap-y-3">
                {trustNodes}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Отступ снизу на телефоне растёт с высотой экрана: 2rem на 667px и ниже, 6rem от ~858px,
          между ними линейно (≈91px на 844px). Сверху к нему добавляется безопасная зона экрана
          (полоска «домой»). Высота — та же 100svh, что у самого Hero. */}
      <div
        id="booking-panel"
        className="relative pb-[calc(clamp(2rem,2rem_+_(100svh_-_667px)_*_0.335,6rem)_+_env(safe-area-inset-bottom))] md:pb-20 px-6 md:px-12"
      >
        <div className="max-w-[var(--container-width)] mx-auto">
          <DateCheckPanel
            variant="card"
            target="hero"
            submitLabel={siteConfig.directBooking.submitLabel}
            onSubmitSuccess={() => {
              setStep("rooms");
              shareDatesInUrl();
              goToBooking();
            }}
          />
        </div>
      </div>
    </section>
  );
}
