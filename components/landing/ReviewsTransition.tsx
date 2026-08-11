"use client";

import { motion } from "motion/react";
import { siteConfig } from "@/config/site.config";

export function ReviewsTransition() {
  const { reviewsShowcase } = siteConfig;

  return (
    <section className="relative bg-surface-warm text-background overflow-hidden">
      <div className="px-6 md:px-12 pt-14 md:pt-20 lg:pt-24 pb-8 md:pb-14 lg:pb-16">
        <motion.div
          className="max-w-[700px] lg:max-w-none mx-auto text-center"
          initial={{ opacity: 0 }}
          whileInView={{ opacity: 1 }}
          viewport={{ once: true, amount: 0.4 }}
          transition={{ duration: 0.6, ease: "easeOut" }}
        >
          <p className="font-heading text-[22px] md:text-3xl lg:text-[32px] leading-snug text-background/90 lg:whitespace-nowrap">
            {reviewsShowcase.transitionHeading}
          </p>
          <p className="mt-3 md:mt-4 text-sm md:text-[15px] text-background/55">
            {reviewsShowcase.transitionCaption}
          </p>
          <span className="mt-6 md:mt-8 block h-10 md:h-12 w-px bg-background/25 mx-auto" aria-hidden />
        </motion.div>
      </div>

      <div className="absolute inset-x-0 bottom-0 h-10 md:h-20 lg:h-32 leading-[0]" aria-hidden>
        <svg viewBox="0 0 1440 140" preserveAspectRatio="none" className="block w-full h-full">
          <path d="M0,140 L0,70 Q720,-30 1440,70 L1440,140 Z" fill="var(--background)" />
        </svg>
      </div>
    </section>
  );
}
