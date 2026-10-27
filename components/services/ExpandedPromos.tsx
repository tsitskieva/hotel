"use client";

import { motion } from "motion/react";
import { fadeUpVariants } from "@/components/landing/motionVariants";
import { ServiceCardGrid } from "@/components/services/FeaturedServices";
import type { ServiceCardData } from "@/components/services/ServiceCard";
import type { ExpandedPromo } from "@/lib/expandedServices";
import { EXPANDED_INTRO_DEFAULT, type ExpandedIntro } from "@/lib/serviceExpanded";

/**
 * Расширенные услуги на странице «Услуги» (C8): первый блок после Hero. Данные —
 * lib/expandedServices.ts (те же правила готовности, что у страницы услуги: скрытая, черновая и
 * неготовая сюда не попадают). Каждая услуга — та же карточка, что у «Ключевых услуг» (фото сверху,
 * заголовок, короткий текст целиком, факты, круглая стрелка), но настоящая ссылка на /services/<slug>,
 * а не окно. Нет услуг — секции нет, ни заголовка, ни отступа. Одна — без общего заголовка, заголовок
 * карточки тогда h2; две-три — общий заголовок (надзаголовок и заголовок задаёт владелец один раз) и
 * карточки под ним в порядке владельца. Статуса у расширенной нет: сайт не показывает то, чего в её
 * редакторе нельзя задать.
 */
export function ExpandedPromos({ promos, intro = EXPANDED_INTRO_DEFAULT }: { promos: ExpandedPromo[]; intro?: ExpandedIntro }) {
  if (promos.length === 0) return null;
  const several = promos.length > 1;
  const items: ServiceCardData[] = promos.map((promo) => ({
    id: promo.slug,
    title: promo.title,
    description: promo.teaser,
    image: promo.image,
    facts: promo.facts,
    href: promo.href,
    ...(promo.label ? { label: promo.label } : {}),
  }));

  return (
    <section aria-labelledby={several ? "services-expanded-heading" : undefined} className="px-6 md:px-12 pt-20 md:pt-28">
      <div className="max-w-[var(--container-width)] mx-auto">
        {several && (
          <motion.div variants={fadeUpVariants} initial="hidden" whileInView="show" viewport={{ once: true, amount: 0.6 }} className="max-w-2xl">
            {intro.label && <p className="uppercase tracking-wide text-sm text-accent-deep mb-2">{intro.label}</p>}
            <h2 id="services-expanded-heading" className="text-3xl md:text-4xl font-semibold text-balance break-words">
              {intro.heading}
            </h2>
          </motion.div>
        )}
        <ServiceCardGrid items={items} headingLevel={several ? "h3" : "h2"} className={several ? "mt-8 md:mt-12" : ""} />
      </div>
    </section>
  );
}
