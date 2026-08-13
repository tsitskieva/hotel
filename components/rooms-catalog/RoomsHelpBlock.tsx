"use client";

import { motion } from "motion/react";
import { siteConfig } from "@/config/site.config";
import { SupportIcon } from "@/components/rooms-catalog/CatalogIcons";
import { fadeUpVariants } from "@/components/landing/motionVariants";

/**
 * Короткий сервисный блок перед футером — для случаев, которые каталог не закрывает:
 * группа, семья, размещение в нескольких номерах. Намеренно компактнее intro и списка
 * карточек: это не ещё одна секция, а выход для нестандартного запроса.
 */
export function RoomsHelpBlock() {
  const { help } = siteConfig.roomsPage;
  const telHref = `tel:${siteConfig.contact.phone.replace(/[^+\d]/g, "")}`;

  return (
    <motion.aside
      variants={fadeUpVariants}
      initial="hidden"
      whileInView="show"
      viewport={{ once: true, amount: 0.4 }}
      className="rounded-2xl bg-accent-soft/45 px-5 py-6 md:px-8 md:py-7
        flex flex-col md:flex-row md:items-center gap-5 md:gap-8"
    >
      <span className="shrink-0 w-12 h-12 rounded-full bg-card text-accent flex items-center justify-center">
        <SupportIcon className="w-6 h-6" />
      </span>

      <div className="min-w-0 flex-1">
        <h2 className="text-xl font-semibold">{help.heading}</h2>
        <p className="mt-1.5 text-sm opacity-75 max-w-[620px]">{help.description}</p>
      </div>

      <a
        href={telHref}
        className="shrink-0 self-start md:self-auto rounded-xl border border-accent/40 text-accent
          px-6 py-3 text-base font-medium hover:bg-card transition"
      >
        {help.buttonLabel}
      </a>
    </motion.aside>
  );
}
