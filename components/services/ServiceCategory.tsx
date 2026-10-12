"use client";

import { motion } from "motion/react";
import { fadeUpVariants } from "@/components/landing/motionVariants";
import { serviceCategoryIcons } from "@/components/services/ServiceIcons";
import { useServicePopup } from "@/components/services/ServicePopup";
import type { OrdinaryServiceCategory } from "@/lib/showcase";

/** Сколько из 12 колонок сетки занимает категория */
export type CategorySpan = 12 | 6 | 4 | 3;

/* Полные строки классов — Tailwind находит их в исходнике только целиком. */
const smSpanClass: Record<CategorySpan, string> = {
  12: "min-[480px]:col-span-12",
  6: "min-[480px]:col-span-6",
  4: "min-[480px]:col-span-4",
  3: "min-[480px]:col-span-3",
};
const lgSpanClass: Record<CategorySpan, string> = {
  12: "lg:col-span-12",
  6: "lg:col-span-6",
  4: "lg:col-span-4",
  3: "lg:col-span-3",
};
/* Категория шире обычной колонки раскладывает пункты в несколько колонок — без пустоты справа. */
const smListColumns: Record<CategorySpan, string> = {
  12: "min-[480px]:columns-2",
  6: "min-[480px]:columns-1",
  4: "min-[480px]:columns-1",
  3: "min-[480px]:columns-1",
};
const lgListColumns: Record<CategorySpan, string> = {
  12: "lg:columns-3",
  6: "lg:columns-2",
  4: "lg:columns-1",
  3: "lg:columns-1",
};

interface Props {
  category: OrdinaryServiceCategory;
  smSpan: CategorySpan;
  lgSpan: CategorySpan;
  delay?: number;
}

export function ServiceCategoryColumn({ category, smSpan, lgSpan, delay = 0 }: Props) {
  const { open } = useServicePopup();
  const Icon = serviceCategoryIcons[category.icon];
  const headingId = `services-category-${category.key}`;

  return (
    <motion.div
      variants={fadeUpVariants}
      initial="hidden"
      whileInView="show"
      viewport={{ once: true, amount: 0.3 }}
      custom={delay}
      className={`col-span-12 ${smSpanClass[smSpan]} ${lgSpanClass[lgSpan]} min-w-0 border-t border-foreground/15 pt-6`}
    >
      {/* Отступ под иконку появляется только вместе с иконкой: без неё заголовок стоит у края. */}
      <div className="flex items-start gap-3">
        {Icon && <Icon className="w-6 h-6 shrink-0 text-accent -mt-0.5" />}
        <h3
          id={headingId}
          className="text-sm font-semibold uppercase tracking-wide leading-snug break-words text-balance"
        >
          {category.title}
        </h3>
      </div>

      <ul
        aria-labelledby={headingId}
        className={`mt-4 gap-x-8 text-[15px] leading-snug ${smListColumns[smSpan]} ${lgListColumns[lgSpan]}`}
      >
        {category.items.map((item) => (
          // С подробностями (шаг C6) вся строка — кнопка окна: «›» после названия, отклик на наведение
          // и фокус. Без подробностей — та же статичная строка, что раньше
          <li key={item.id} className="break-inside-avoid pb-2.5 opacity-80 break-words has-[button:hover]:opacity-100 has-[button:focus-visible]:opacity-100">
            {item.popup ? (
              <button
                type="button"
                onClick={(event) => item.popup && open(item.popup, event.currentTarget)}
                aria-haspopup="dialog"
                className="group/row flex w-full cursor-pointer items-baseline gap-1.5 rounded-sm text-left transition-colors
                  hover:text-accent-deep focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
              >
                <span className="min-w-0 break-words decoration-accent/40 underline-offset-4 group-hover/row:underline">{item.title}</span>
                <span aria-hidden className="shrink-0 text-accent-deep transition-transform group-hover/row:translate-x-0.5 motion-reduce:transition-none">
                  ›
                </span>
              </button>
            ) : (
              item.title
            )}
          </li>
        ))}
      </ul>
    </motion.div>
  );
}
