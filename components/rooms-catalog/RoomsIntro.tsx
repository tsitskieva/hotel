"use client";

import Link from "next/link";
import { motion } from "motion/react";
import { siteConfig } from "@/config/site.config";
import { useBooking } from "@/components/booking/BookingProvider";
import { withStay } from "@/components/booking/stayParams";
import { trustIcons } from "@/components/rooms-catalog/CatalogIcons";
import { fadeUpVariants } from "@/components/landing/motionVariants";

/**
 * Вводная часть каталога — намеренно компактная типографика, а не полноэкранный hero:
 * ниже идут крупные фотографии номеров, и большой блок сверху только отодвигал бы
 * карточки за пределы первого экрана.
 */
export function RoomsIntro() {
  const { checkIn, checkOut, adults, children } = useBooking();
  const { roomsPage } = siteConfig;

  const homeHref = withStay("/", { checkIn, checkOut, adults, children });

  return (
    <motion.div initial="hidden" animate="show">
      <motion.nav
        aria-label="Хлебные крошки"
        className="flex items-center gap-2 text-sm text-foreground/60"
        variants={fadeUpVariants}
        custom={0}
      >
        <Link href={homeHref} className="hover:text-accent transition">
          Главная
        </Link>
        <span aria-hidden>→</span>
        <span aria-current="page" className="text-foreground">
          Номера
        </span>
      </motion.nav>

      <div className="mt-6 md:mt-8 flex flex-col lg:flex-row lg:items-start lg:justify-between gap-8 lg:gap-12">
        <motion.div className="lg:max-w-[480px]" variants={fadeUpVariants} custom={0.08}>
          <p className="uppercase tracking-wide text-sm text-accent mb-2">{roomsPage.eyebrow}</p>
          <h1 className="text-3xl md:text-4xl font-semibold leading-tight">{roomsPage.heading}</h1>
          <p className="mt-3 text-base md:text-lg opacity-70">{roomsPage.intro}</p>
        </motion.div>

        <motion.ul
          className="grid grid-cols-1 sm:grid-cols-3 gap-x-6 gap-y-4 lg:flex-1 lg:max-w-[660px]"
          variants={fadeUpVariants}
          custom={0.16}
        >
          {roomsPage.trustItems.map((item) => {
            const Icon = trustIcons[item.icon];
            return (
              <li key={item.title} className="flex items-start gap-3">
                <span className="shrink-0 mt-0.5 w-9 h-9 rounded-xl bg-accent-soft text-accent flex items-center justify-center">
                  <Icon className="w-[18px] h-[18px]" />
                </span>
                <span className="min-w-0">
                  <span className="block text-sm font-semibold leading-snug">{item.title}</span>
                  <span className="block mt-0.5 text-xs opacity-65 leading-snug">
                    {item.description}
                  </span>
                </span>
              </li>
            );
          })}
        </motion.ul>
      </div>
    </motion.div>
  );
}
