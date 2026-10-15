"use client";

import Link from "next/link";
import { motion } from "motion/react";
import { siteConfig } from "@/config/site.config";
import { fadeUpVariants, imageMaskVariants } from "@/components/landing/motionVariants";
import { CoverImage } from "@/components/layout/CoverImage";
import type { HomeCareBlock } from "@/lib/homeCare";

/**
 * «Сервис и забота»: содержимое — из базы (lib/homeCare.ts, настраивается в «Услуги → На главной»),
 * компонент получает готовый блок и сам ничего не решает: услуги, недоступные гостю, в него не
 * попадают, нет блока — секцию не рисует страница. Ссылка «Все услуги отеля» → /services системная,
 * её подпись и адрес — настройка студии (siteConfig.care), не владельца. Пункт без описания — только
 * заголовок. Пункты — компактная группа по центру высоты фото (без растяжения на равные строки); фото 3:2 при
 * двух отображаемых услугах и 4:3 при 3–4.
 */
export function Care({ block }: { block: HomeCareBlock }) {
  const { eyebrow, heading, intro, image, items } = block;
  const { linkLabel, linkHref } = siteConfig.care;

  return (
    <section id="services" className="px-6 md:px-12 py-20">
      <motion.div
        className="max-w-[var(--container-width)] mx-auto grid grid-cols-1 lg:grid-cols-5 gap-y-8 lg:gap-x-10 lg:gap-y-10"
        initial="hidden"
        whileInView="show"
        viewport={{ once: true, amount: 0.15 }}
      >
        <motion.div
          className="order-1 lg:order-none lg:col-start-1 lg:col-span-3 lg:row-start-1"
          variants={fadeUpVariants}
        >
          {eyebrow && <p className="uppercase tracking-wide text-sm text-accent mb-2">{eyebrow}</p>}
          <h2 className="text-3xl md:text-4xl font-semibold">{heading}</h2>
        </motion.div>

        {intro && (
          <motion.p
            className="order-2 lg:order-none lg:col-start-4 lg:col-span-2 lg:row-start-1 lg:self-center lg:mt-6 opacity-70"
            variants={fadeUpVariants}
            custom={0.1}
          >
            {intro}
          </motion.p>
        )}

        <motion.div
          className={`order-3 lg:order-none lg:col-start-1 lg:col-span-3 lg:row-start-2 relative rounded-2xl overflow-hidden ${
            items.length <= 2 ? "aspect-[3/2]" : "aspect-[4/3]"
          }`}
          variants={imageMaskVariants}
        >
          <CoverImage image={image} sizes="(min-width: 1024px) 56vw, 100vw" />
        </motion.div>

        {/* Колонка растянута на высоту фото; список вместе со ссылкой — компактная группа по центру этой
            высоты. Фото при двух отображаемых услугах горизонтальное (3:2), при 3–4 выше (4:3), и если
            тексты длиннее — колонка растёт сама, ничего не обрезается и высота не фиксируется */}
        <div className="order-4 lg:order-none lg:col-start-4 lg:col-span-2 lg:row-start-2 flex flex-col lg:justify-center">
          <div className="flex flex-col divide-y divide-foreground/10">
            {items.map((item, index) => (
              <motion.div
                key={`item-${item.id}`}
                className="flex items-baseline gap-3 py-5 first:pt-0 last:pb-0"
                variants={fadeUpVariants}
                custom={index * 0.08}
              >
                {/* Номер — второстепенная метка у начала заголовка; описание стоит под заголовком, не под номером */}
                <span className="w-6 shrink-0 text-sm font-medium tabular-nums text-accent/80" aria-hidden>
                  {String(index + 1).padStart(2, "0")}
                </span>
                <div className="min-w-0">
                  <h3 className="text-lg md:text-xl font-semibold leading-snug">{item.title}</h3>
                  {item.description && <p className="text-sm md:text-base opacity-70 mt-1">{item.description}</p>}
                </div>
              </motion.div>
            ))}
          </div>

          <Link
            href={linkHref}
            className="mt-8 inline-flex items-center gap-2 self-start text-base font-medium text-foreground hover:text-accent transition"
          >
            {linkLabel}
            <span className="text-accent text-lg leading-none" aria-hidden>→</span>
          </Link>
        </div>
      </motion.div>
    </section>
  );
}
