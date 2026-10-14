"use client";

import { useId, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { siteConfig } from "@/config/site.config";
import { fadeUpVariants } from "@/components/landing/motionVariants";
import { useHotelContacts } from "@/components/layout/HotelContactsProvider";
import { telHref } from "@/lib/hotelContactLinks";

function ChevronDownIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden
    >
      <path d="M6 9l6 6 6-6" />
    </svg>
  );
}

export function Faq() {
  const { faq } = siteConfig;
  const { phone } = useHotelContacts();
  const baseId = useId();
  const prefersReducedMotion = useReducedMotion();
  // Одновременно открыт только один вопрос; изначально свёрнуты все.
  const [openIndex, setOpenIndex] = useState<number | null>(null);

  return (
    <section id="faq" className="px-6 md:px-12 py-16 md:py-24">
      <div
        className="max-w-[var(--container-width)] mx-auto grid grid-cols-1
          lg:grid-cols-[minmax(0,32%)_minmax(0,1fr)] gap-y-10 lg:gap-x-20"
      >
        <motion.div initial="hidden" whileInView="show" viewport={{ once: true, amount: 0.3 }}>
          <motion.div variants={fadeUpVariants} custom={0}>
            <p className="uppercase tracking-wide text-sm text-accent mb-2">{faq.eyebrow}</p>
            <h2 className="text-3xl md:text-4xl font-semibold leading-[1.15] text-balance max-w-[320px]">
              {faq.heading}
            </h2>
          </motion.div>

          <motion.p
            className="mt-4 opacity-70 max-w-[380px]"
            variants={fadeUpVariants}
            custom={0.08}
          >
            {faq.description}
          </motion.p>

          <motion.div variants={fadeUpVariants} custom={0.16}>
            <a
              href={telHref(phone)}
              className="group mt-6 inline-flex items-center gap-2 text-base font-medium text-accent
                hover:text-foreground transition
                focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-accent"
            >
              {faq.contactLabel}
              <span
                aria-hidden
                className="text-lg leading-none transition-transform duration-300 group-hover:translate-x-1"
              >
                →
              </span>
            </a>
          </motion.div>
        </motion.div>

        <motion.div initial="hidden" whileInView="show" viewport={{ once: true, amount: 0.1 }}>
          {faq.items.map((item, index) => {
            const isOpen = openIndex === index;
            const panelId = `${baseId}-panel-${index}`;
            const triggerId = `${baseId}-trigger-${index}`;

            return (
              <motion.div
                key={item.question}
                className="border-t border-foreground/12 last:border-b"
                variants={fadeUpVariants}
                custom={index * 0.05}
              >
                <h3>
                  <button
                    type="button"
                    id={triggerId}
                    aria-expanded={isOpen}
                    aria-controls={panelId}
                    onClick={() => setOpenIndex(isOpen ? null : index)}
                    className="w-full flex items-center justify-between gap-6 py-5 md:py-6 text-left
                      cursor-pointer hover:text-accent transition-colors
                      focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent"
                  >
                    {/* font-sans: глобальный стиль даёт h1–h4 заголовочный serif,
                        но вопросы — интерактивные строки, а не заголовки блоков */}
                    <span className="font-sans text-base md:text-lg font-medium">
                      {item.question}
                    </span>
                    <ChevronDownIcon
                      className={`w-5 h-5 shrink-0 text-accent transition-transform duration-300 ${
                        isOpen ? "rotate-180" : ""
                      }`}
                    />
                  </button>
                </h3>

                <AnimatePresence initial={false}>
                  {isOpen && (
                    <motion.div
                      key="panel"
                      id={panelId}
                      role="region"
                      aria-labelledby={triggerId}
                      initial={{ height: 0, opacity: 0 }}
                      animate={{ height: "auto", opacity: 1 }}
                      exit={{ height: 0, opacity: 0 }}
                      transition={
                        prefersReducedMotion
                          ? { duration: 0 }
                          : { duration: 0.38, ease: [0.22, 1, 0.36, 1] }
                      }
                      className="overflow-hidden"
                    >
                      <p className="pb-6 md:pr-12 max-w-[68ch] opacity-70 leading-relaxed">
                        {item.answer}
                      </p>
                    </motion.div>
                  )}
                </AnimatePresence>
              </motion.div>
            );
          })}
        </motion.div>
      </div>
    </section>
  );
}
