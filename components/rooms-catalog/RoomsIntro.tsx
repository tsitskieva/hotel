"use client";

import { motion } from "motion/react";
import { siteConfig } from "@/config/site.config";
import { useBooking } from "@/components/booking/BookingProvider";
import { withStay } from "@/components/booking/stayParams";
import { trustIcons } from "@/components/rooms-catalog/CatalogIcons";
import { fadeUpVariants } from "@/components/landing/motionVariants";
import { Breadcrumbs } from "@/components/layout/Breadcrumbs";

/**
 * Вводная часть каталога — намеренно компактная типографика, а не полноэкранный hero:
 * ниже идут крупные фотографии номеров, и большой блок сверху только отодвигал бы
 * карточки за пределы первого экрана.
 */
export function RoomsIntro() {
  const { checkIn, checkOut, party } = useBooking();
  const { roomsPage } = siteConfig;

  const homeHref = withStay("/", { checkIn, checkOut, party });

  return (
    <motion.div initial="hidden" animate="show">
      <motion.div variants={fadeUpVariants} custom={0}>
        <Breadcrumbs items={[{ label: "Главная", href: homeHref }, { label: "Номера" }]} />
      </motion.div>

      {/* Преимущества — одна группа из трёх равных пунктов. Рядом с H1 только с xl: уже (1024–1279)
          трём колонкам справа не хватало ширины, и заголовки наезжали друг на друга. До lg — список
          с иконкой слева (пункт в одну-две строки), с lg — ряд из трёх с иконкой над текстом */}
      <div className="mt-6 md:mt-8 flex flex-col xl:flex-row xl:items-start xl:justify-between gap-8 xl:gap-12">
        <motion.div className="xl:max-w-[480px]" variants={fadeUpVariants} custom={0.08}>
          <p className="uppercase tracking-wide text-sm text-accent mb-2">{roomsPage.eyebrow}</p>
          <h1 className="text-3xl md:text-4xl font-semibold leading-tight">{roomsPage.heading}</h1>
          <p className="mt-3 text-base md:text-lg opacity-70">{roomsPage.intro}</p>
        </motion.div>

        <motion.ul
          className="grid grid-cols-1 gap-y-5 lg:grid-cols-3 lg:gap-x-8 xl:flex-1 xl:max-w-[720px] xl:gap-x-6"
          variants={fadeUpVariants}
          custom={0.16}
        >
          {roomsPage.trustItems.map((item) => {
            const Icon = trustIcons[item.icon];
            return (
              <li key={item.title} className="flex items-start gap-3.5 lg:flex-col lg:gap-3">
                <span className="shrink-0 w-10 h-10 rounded-xl bg-accent-soft text-accent flex items-center justify-center">
                  <Icon className="w-5 h-5" />
                </span>
                <span className="min-w-0">
                  <span className="block text-base font-semibold leading-snug">{item.title}</span>
                  {/* text-balance — строки описания примерно равной длины: пункты одинаковы по весу */}
                  <span className="block mt-1.5 text-sm leading-snug text-balance text-foreground/70">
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
