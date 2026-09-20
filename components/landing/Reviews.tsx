"use client";

import { motion } from "motion/react";
import { siteConfig } from "@/config/site.config";
import { fadeUpVariants } from "@/components/landing/motionVariants";

export function Reviews() {
  const { reviewsShowcase } = siteConfig;

  return (
    <section id="reviews" className="px-6 md:px-12 pt-10 md:pt-14 pb-20">
      <div className="max-w-[var(--container-width)] mx-auto">
        <div className="grid grid-cols-1 lg:grid-cols-[3fr_2fr] gap-x-20 gap-y-12">
          <motion.div initial="hidden" whileInView="show" viewport={{ once: true, amount: 0.2 }}>
            <motion.div variants={fadeUpVariants} custom={0}>
              <p className="uppercase tracking-wide text-sm text-accent mb-2">{reviewsShowcase.eyebrow}</p>
              <h2 className="text-3xl md:text-4xl font-semibold leading-[1.15] max-w-[560px] mb-4">
                {reviewsShowcase.heading}
              </h2>
            </motion.div>

            <motion.p className="opacity-70 max-w-[480px] mb-10 md:mb-12" variants={fadeUpVariants} custom={0.08}>
              {reviewsShowcase.intro}
            </motion.p>

            <motion.blockquote variants={fadeUpVariants} custom={0.16}>
              <div className="flex items-start gap-4 mb-5">
                <span className="font-heading text-accent/40 text-5xl md:text-[56px] leading-none" aria-hidden>
                  «
                </span>
                <span className="flex-1 h-px bg-foreground/15 mt-[32px] md:mt-[37px]" aria-hidden />
              </div>
              <p className="text-2xl md:text-[26px] leading-[1.5] text-foreground">{reviewsShowcase.quote.text}</p>
              <footer className="mt-5 md:mt-6">
                <cite className="not-italic font-semibold text-base block">{reviewsShowcase.quote.author}</cite>
                <p className="text-sm opacity-70 mt-1">
                  {reviewsShowcase.quote.context}
                  {(reviewsShowcase.quote.source || reviewsShowcase.quote.date) && (
                    <>
                      {" · "}
                      {[reviewsShowcase.quote.source, reviewsShowcase.quote.date].filter(Boolean).join(" · ")}
                    </>
                  )}
                </p>
              </footer>
            </motion.blockquote>
          </motion.div>

          <motion.div initial="hidden" whileInView="show" viewport={{ once: true, amount: 0.2 }}>
            {reviewsShowcase.ratingValue && (
              <>
                <motion.div variants={fadeUpVariants} custom={0}>
                  <p className="font-heading text-accent text-7xl md:text-8xl leading-none">
                    {reviewsShowcase.ratingValue}
                  </p>
                  <p className="text-sm opacity-70 mt-4 leading-relaxed">
                    {reviewsShowcase.ratingSource}
                    <br />
                    {reviewsShowcase.ratingCount}
                  </p>
                </motion.div>

                <div className="h-px bg-foreground/10 my-8" aria-hidden />
              </>
            )}

            <motion.p className="text-base md:text-lg font-medium mb-5" variants={fadeUpVariants} custom={0.08}>
              {reviewsShowcase.highlightsLabel}
            </motion.p>

            <div className="flex flex-col gap-y-4">
              {reviewsShowcase.highlights.flatMap((highlight, index) => [
                <motion.div
                  key={`highlight-${highlight}`}
                  className="flex items-center gap-4"
                  variants={fadeUpVariants}
                  custom={0.12 + index * 0.08}
                >
                  <span className="w-10 shrink-0 text-accent font-heading text-3xl md:text-4xl">
                    {String(index + 1).padStart(2, "0")}
                  </span>
                  <span className="self-stretch w-px bg-foreground/15 shrink-0" aria-hidden />
                  <p className="text-base md:text-lg">{highlight}</p>
                </motion.div>,
                <div key={`highlight-divider-${highlight}`} className="h-px bg-foreground/10" aria-hidden="true" />,
              ])}
            </div>
          </motion.div>
        </div>

        <div className="h-px bg-foreground/10 mt-8 md:mt-12" aria-hidden />

        <motion.div
          className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-10 md:gap-14 mt-8 md:mt-12
            lg:divide-x lg:divide-foreground/10"
          initial="hidden"
          whileInView="show"
          viewport={{ once: true, amount: 0.15 }}
        >
          {reviewsShowcase.notes.map((note, index) => (
            <motion.div
              key={note.name}
              className={index > 0 ? "lg:pl-7" : ""}
              variants={fadeUpVariants}
              custom={index * 0.09}
            >
              <span className="text-accent/60 font-heading text-2xl md:text-[28px] leading-none" aria-hidden>
                «
              </span>
              <p className="text-sm md:text-base opacity-80 leading-[1.5] mt-4">{note.text}</p>
              <div className="flex items-center gap-3 mt-4">
                <span className="text-accent text-sm tracking-[2px]" aria-hidden>
                  {"★".repeat(note.rating)}
                  <span className="opacity-30">{"★".repeat(5 - note.rating)}</span>
                </span>
                <span className="sr-only">{`${note.rating} из 5`}</span>
                <span className="text-sm opacity-70">
                  {note.name}, {note.city}
                </span>
              </div>
              {/* Источник и давность — чтобы отзыв читался как настоящий, а не написанный отелем. */}
              <p className="text-xs opacity-55 mt-1.5">
                {note.source} · {note.date}
              </p>
            </motion.div>
          ))}
        </motion.div>

        <div className="h-px bg-foreground/10 mt-12 md:mt-16" aria-hidden />

        <motion.div
          className="flex flex-col items-center gap-6 md:flex-row md:justify-center md:gap-12 mt-8 md:mt-10"
          initial="hidden"
          whileInView="show"
          viewport={{ once: true, amount: 0.3 }}
          variants={fadeUpVariants}
        >
          <a
            href={siteConfig.location.mapUrl}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={`${reviewsShowcase.allReviewsLabel} об отеле «${siteConfig.business.name}» на Яндекс Картах (откроется в новой вкладке)`}
            className="group inline-flex items-center gap-2 text-base font-medium text-foreground hover:text-accent transition"
          >
            {reviewsShowcase.allReviewsLabel}
            <span
              aria-hidden
              className="text-accent text-lg leading-none transition-transform duration-300 group-hover:translate-x-1"
            >
              →
            </span>
          </a>

          <a
            href="#booking-panel"
            className="shrink-0 rounded-xl bg-accent text-white px-5 py-2.5 font-medium hover:brightness-110 transition"
          >
            {siteConfig.booking.cta.checkDates}
          </a>
        </motion.div>
      </div>
    </section>
  );
}
