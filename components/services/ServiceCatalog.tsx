"use client";

import { motion } from "motion/react";
import { fadeUpVariants } from "@/components/landing/motionVariants";
import { ServiceCategoryColumn, type CategorySpan } from "@/components/services/ServiceCategory";
import type { OrdinaryServiceCategory } from "@/lib/showcase";

interface Props {
  eyebrow?: string;
  heading: string;
  subheading?: string;
  categories: OrdinaryServiceCategory[];
}

/**
 * «Ещё для вашего комфорта»: обычные услуги по категориям из единой модели (lib/showcase.ts,
 * getOrdinaryServiceCatalog). Сетка 12 колонок. Колонок категорий на экране: 1 на узком mobile, 2 с 480px, до 4 с lg.
 * Неполный последний ряд растягивается на всю ширину (1 → 12, 2 → по 6, 3 → по 4), поэтому
 * при любом числе категорий пустых ячеек нет — а широкая категория раскладывает свои пункты
 * в несколько колонок, чтобы не оставлять пустоту справа.
 */
function spans(index: number, count: number, perRow: number): CategorySpan {
  const columns = Math.min(count, perRow);
  const remainder = count % columns;
  const inLastPartialRow = remainder > 0 && index >= count - remainder;
  const cells = inLastPartialRow ? remainder : columns;
  return (12 / cells) as CategorySpan;
}

export function ServiceCatalog({ eyebrow, heading, subheading, categories }: Props) {
  const filled = categories.filter((category) => category.items.length > 0);
  if (filled.length === 0) return null;

  return (
    <section aria-labelledby="services-catalog-heading" className="px-6 md:px-12 pt-20 md:pt-28">
      <div className="max-w-[var(--container-width)] mx-auto">
        <motion.div
          variants={fadeUpVariants}
          initial="hidden"
          whileInView="show"
          viewport={{ once: true, amount: 0.6 }}
          className="max-w-2xl"
        >
          {eyebrow && <p className="uppercase tracking-wide text-sm text-accent mb-2">{eyebrow}</p>}
          <h2 id="services-catalog-heading" className="text-3xl md:text-4xl font-semibold text-balance">
            {heading}
          </h2>
          {subheading && <p className="mt-3 text-base md:text-lg opacity-70">{subheading}</p>}
        </motion.div>

        <div className="mt-10 md:mt-12 grid grid-cols-12 min-[480px]:gap-x-8 gap-y-10">
          {filled.map((category, index) => (
            <ServiceCategoryColumn
              key={category.key}
              category={category}
              smSpan={spans(index, filled.length, 2)}
              lgSpan={spans(index, filled.length, 4)}
              delay={(index % 4) * 0.06}
            />
          ))}
        </div>
      </div>
    </section>
  );
}
