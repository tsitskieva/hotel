"use client";

import Link from "next/link";
import { motion } from "motion/react";
import { fadeUpVariants, imageMaskVariants } from "@/components/landing/motionVariants";
import { CoverImage } from "@/components/layout/CoverImage";
import { RestaurantIcon } from "@/components/restaurant/RestaurantIcons";
import { Button } from "@/components/ui/Button";
import type { HomeRestaurant } from "@/lib/restaurantPage";

/**
 * «Ресторан» на главной (после «Сервиса и заботы», перед «Расположением»). Данные — getHomeRestaurant (lib/restaurant.ts): часы —
 * текст владельца как есть, расположение и тексты — студия; пустой факт не выводится и места не занимает. Блок есть, только пока
 * доступен раздел «Ресторан». На lg+ текст ≈40% слева, фото ≈60% справа (порядок чтения и mobile — фото, затем текст), без рамки, тени и карточки; текст на фото не накладывается.
 * Ниже lg — одна колонка: фото, текст, факты, действия. «Посмотреть меню» — только при загруженном PDF и заметно слабее кнопки.
 */
export function Restaurant({ restaurant }: { restaurant: HomeRestaurant }) {
  const { image, facts, menuLink } = restaurant;

  return (
    <section id="restaurant" aria-labelledby="home-restaurant-heading" className="px-6 py-16 md:px-12 md:py-20">
      <motion.div
        className={`mx-auto grid max-w-[var(--container-width)] items-center gap-8 lg:gap-14 ${image ? "lg:grid-cols-[40fr_60fr]" : ""}`}
        initial="hidden"
        whileInView="show"
        viewport={{ once: true, amount: 0.15 }}
      >
        {image && (
          <motion.div className="relative aspect-[3/2] overflow-hidden rounded-2xl lg:order-2" variants={imageMaskVariants}>
            <CoverImage image={image} sizes="(min-width: 1024px) 48rem, 100vw" />
          </motion.div>
        )}

        <div className="min-w-0 lg:order-1">
          <motion.div variants={fadeUpVariants} custom={0}>
            <p className="mb-3 text-sm uppercase tracking-wide text-accent-deep">{restaurant.eyebrow}</p>
            <h2 id="home-restaurant-heading" className="text-3xl font-semibold leading-tight text-balance md:text-4xl lg:text-5xl">
              {restaurant.heading}
            </h2>
          </motion.div>

          <motion.p className="mt-4 max-w-[34rem] opacity-75 md:text-lg" variants={fadeUpVariants} custom={0.08}>
            {restaurant.text}
          </motion.p>

          {facts.length > 0 && (
            <motion.ul className="mt-6 space-y-3" variants={fadeUpVariants} custom={0.16}>
              {facts.map((fact) => (
                <li key={fact.icon} className="flex items-center gap-3">
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-accent-soft text-accent-deep">
                    <RestaurantIcon name={fact.icon} className="h-[18px] w-[18px]" />
                  </span>
                  <span className="min-w-0 text-[0.95rem] font-medium leading-snug [overflow-wrap:anywhere]">{fact.text}</span>
                </li>
              ))}
            </motion.ul>
          )}

          <motion.div className="mt-7 flex flex-col items-start gap-4" variants={fadeUpVariants} custom={0.24}>
            <Button href={restaurant.href} className="group gap-3">
              {restaurant.linkLabel}
              <span aria-hidden className="transition-transform duration-300 group-hover:translate-x-1">
                →
              </span>
            </Button>
            {menuLink && (
              <Link
                href={menuLink.href}
                className="group inline-flex items-center gap-1.5 border-b border-accent-deep/40 pb-0.5 text-sm font-medium text-accent-deep transition hover:border-accent-deep focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-accent"
              >
                {menuLink.label}
                <span aria-hidden className="transition-transform duration-300 group-hover:translate-x-1">
                  →
                </span>
              </Link>
            )}
          </motion.div>
        </div>
      </motion.div>
    </section>
  );
}
