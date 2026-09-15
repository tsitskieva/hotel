"use client";

import Image from "next/image";
import Link from "next/link";
import { motion } from "motion/react";
import { siteConfig } from "@/config/site.config";
import { fadeUpVariants, imageMaskVariants } from "@/components/landing/motionVariants";

export function Care() {
  const { care } = siteConfig;
  // На главной — не более 4 пунктов; остальные уходят по ссылке "Все услуги отеля".
  const items = care.items.slice(0, 4);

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
          <p className="uppercase tracking-wide text-sm text-accent mb-2">{care.eyebrow}</p>
          <h2 className="text-3xl md:text-4xl font-semibold">{care.heading}</h2>
        </motion.div>

        <motion.p
          className="order-2 lg:order-none lg:col-start-4 lg:col-span-2 lg:row-start-1 lg:self-center lg:mt-6 opacity-70"
          variants={fadeUpVariants}
          custom={0.1}
        >
          {care.intro}
        </motion.p>

        <motion.div
          className="order-3 lg:order-none lg:col-start-1 lg:col-span-3 lg:row-start-2 relative rounded-2xl overflow-hidden aspect-[4/3]"
          variants={imageMaskVariants}
        >
          <Image src={care.image} alt={care.heading} fill unoptimized className="object-cover" />
        </motion.div>

        <div className="order-4 lg:order-none lg:col-start-4 lg:col-span-2 lg:row-start-2 flex flex-col">
          <div className="lg:flex-1 flex flex-col justify-between gap-y-5">
            {items.flatMap((item, index) => [
              <motion.div
                key={`item-${item.title}`}
                className="flex items-center gap-4"
                variants={fadeUpVariants}
                custom={index * 0.08}
              >
                <span className="w-10 shrink-0 text-accent font-heading text-3xl md:text-4xl">
                  {String(index + 1).padStart(2, "0")}
                </span>
                <span className="self-stretch w-px bg-foreground/15 shrink-0" aria-hidden />
                <div>
                  <h3 className="text-lg md:text-xl font-semibold">{item.title}</h3>
                  {/* мин-высота под 2 строки — чтобы все пункты были одной высоты независимо от длины описания */}
                  <p className="text-sm md:text-base opacity-70 mt-1 min-h-[2.5rem] md:min-h-[3rem]">
                    {item.description}
                  </p>
                </div>
              </motion.div>,
              <div key={`divider-${item.title}`} className="h-px bg-foreground/10" aria-hidden="true" />,
            ])}
          </div>

          <Link
            href={care.linkHref}
            className="pt-6 inline-flex items-center gap-2 text-base font-medium text-foreground hover:text-accent transition"
          >
            {care.linkLabel}
            <span className="text-accent text-lg leading-none" aria-hidden>→</span>
          </Link>
        </div>
      </motion.div>
    </section>
  );
}
