"use client";

import { motion } from "motion/react";
import { fadeUpVariants } from "@/components/landing/motionVariants";
import { ServiceCard, type ServiceCardData } from "@/components/services/ServiceCard";
import {
  featuredMediaClass,
  featuredSpan,
  featuredSpanClass,
  type FeaturedSpan,
} from "@/components/services/featuredLayout";
import type { ServiceStatus } from "@/types";

interface Props {
  heading: string;
  caption?: string;
  items: ServiceCardData[];
  statusLabels: Record<ServiceStatus, string>;
}

/* Ширина фото в слоте: пара — 55% / 45% контейнера на lg, половина на tablet; широкая —
   половина контейнера в горизонтальной раскладке на lg, во всю ширину ниже; на mobile фото во всю ширину. */
const mediaSizes: Record<FeaturedSpan, string> = {
  wide: "(min-width: 1024px) 55vw, (min-width: 768px) 50vw, 100vw",
  narrow: "(min-width: 1024px) 45vw, (min-width: 768px) 50vw, 100vw",
  full: "(min-width: 1024px) 50vw, 100vw",
};

/**
 * Сетка карточек услуг — общая у «Ключевых» и расширенных: пары с чередованием ширины, нечётная
 * последняя на всю строку (featuredLayout.ts). Заголовок секции — снаружи; `headingLevel` — уровень
 * заголовков карточек под ним
 */
export function ServiceCardGrid({
  items,
  statusLabels,
  headingLevel,
  className = "",
}: {
  items: ServiceCardData[];
  statusLabels?: Record<ServiceStatus, string>;
  headingLevel?: "h2" | "h3";
  className?: string;
}) {
  return (
    <div className={`grid grid-cols-1 md:grid-cols-2 lg:grid-cols-20 gap-6 lg:gap-8 ${className}`}>
      {items.map((service, index) => {
        const span = featuredSpan(index, items.length);
        return (
          <div key={service.id} className={featuredSpanClass[span]}>
            <ServiceCard
              service={service}
              statusLabel={service.status && statusLabels ? statusLabels[service.status] : undefined}
              mediaClassName={featuredMediaClass[span]}
              sizes={mediaSizes[span]}
              delay={index % 2 === 1 ? 0.08 : 0}
              headingLevel={headingLevel}
            />
          </div>
        );
      })}
    </div>
  );
}

export function FeaturedServices({ heading, caption, items, statusLabels }: Props) {
  if (items.length === 0) return null;

  return (
    <section aria-labelledby="services-featured-heading" className="px-6 md:px-12 pt-20 md:pt-28">
      <div className="max-w-[var(--container-width)] mx-auto">
        <motion.div
          variants={fadeUpVariants}
          initial="hidden"
          whileInView="show"
          viewport={{ once: true, amount: 0.6 }}
          className="flex flex-col md:flex-row md:items-end md:justify-between gap-2 md:gap-10"
        >
          <h2 id="services-featured-heading" className="text-3xl md:text-4xl font-semibold text-balance">
            {heading}
          </h2>
          {caption && (
            <p className="text-sm md:text-base opacity-70 md:text-right md:max-w-[22rem] md:pb-1">{caption}</p>
          )}
        </motion.div>

        <ServiceCardGrid items={items} statusLabels={statusLabels} headingLevel="h3" className="mt-8 md:mt-12" />
      </div>
    </section>
  );
}
