"use client";

import { motion } from "motion/react";
import { CoverImage } from "@/components/layout/CoverImage";
import { fadeUpVariants } from "@/components/landing/motionVariants";
import { serviceFactIcons } from "@/components/services/ServiceIcons";
import type { KeyServiceCard } from "@/lib/showcase";

/** Карточка ключевой услуги — из lib/showcase.ts (единая модель услуг) */
export type ServiceCardData = KeyServiceCard;

interface Props {
  service: ServiceCardData;
  statusLabel?: string;
  /** Пропорции фото — задаёт сетка (featuredMediaClass), карточка их не выбирает */
  mediaClassName: string;
  /** Реальная ширина слота фото для srcset */
  sizes: string;
  delay?: number;
}

function Badge({ label, onPhoto }: { label: string; onPhoto: boolean }) {
  return (
    <span
      className={`inline-block rounded-full text-[11px] font-semibold uppercase tracking-wide px-3 py-1 ${
        onPhoto ? "bg-card/95 text-accent-deep shadow-sm" : "bg-card text-accent-deep"
      }`}
    >
      {label}
    </span>
  );
}

/**
 * Карточка ключевой услуги в editorial-подаче: фото и текст прямо на фоне страницы, без
 * «коробки» карточки магазина. Раскладка зависит от ширины РОДИТЕЛЯ (container query), а не
 * экрана: в узкой ячейке — фото сверху, в ячейке шире 46rem — фото слева, текст справа.
 * Порог выше самой широкой ячейки пары (≈43rem), поэтому в одной строке никогда не
 * окажутся горизонтальная и вертикальная карточки рядом.
 */
export function ServiceCard({ service, statusLabel, mediaClassName, sizes, delay = 0 }: Props) {
  const { image, title, description, facts } = service;

  return (
    <motion.article
      variants={fadeUpVariants}
      initial="hidden"
      whileInView="show"
      viewport={{ once: true, amount: 0.2 }}
      custom={delay}
      className="@container h-full"
    >
      {/* Без фото — та же карточка без изображения: текст прямо на фоне страницы, как у карточек
          с фото, без своей подложки и без пустого места под фото. Бейдж — над заголовком. */}
      <div
        className={
          image
            ? "flex flex-col @min-[46rem]:flex-row @min-[46rem]:items-center gap-5 @min-[46rem]:gap-10"
            : "flex flex-col"
        }
      >
        {image && (
          <div
            className={`relative w-full rounded-2xl overflow-hidden ${mediaClassName}
              @min-[46rem]:w-1/2 @min-[46rem]:shrink-0`}
          >
            <CoverImage image={image} sizes={sizes} />
            {statusLabel && (
              <span className="absolute top-4 left-4">
                <Badge label={statusLabel} onPhoto />
              </span>
            )}
          </div>
        )}

        <div className="min-w-0 flex-1">
          {!image && statusLabel && (
            <div className="mb-4">
              <Badge label={statusLabel} onPhoto={false} />
            </div>
          )}

          <h3 className="text-2xl @min-[28rem]:text-[28px] font-semibold leading-snug text-balance break-words">
            {title}
          </h3>
          <p className="mt-3 text-base opacity-75 leading-relaxed max-w-[34rem]">{description}</p>

          {/* Факты — по порядку владельца; иконка и подпись у типа системные. Стоимость выделена, как раньше цена */}
          {facts.length > 0 && (
            <ul className="mt-5 flex flex-wrap items-center gap-x-5 gap-y-2 text-sm">
              {facts.map((fact) => {
                const Icon = serviceFactIcons[fact.icon];
                return (
                  <li key={fact.key} className={`flex items-center gap-2 min-w-0 ${fact.key === "price" ? "font-semibold" : ""}`}>
                    <Icon className="w-[18px] h-[18px] shrink-0 text-accent" />
                    <span className="sr-only">{fact.label}: </span>
                    <span className="break-words">{fact.value}</span>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>
    </motion.article>
  );
}
