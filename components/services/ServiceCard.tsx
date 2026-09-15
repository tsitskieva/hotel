"use client";

import { motion } from "motion/react";
import { CoverImage } from "@/components/layout/CoverImage";
import { fadeUpVariants } from "@/components/landing/motionVariants";
import { ClockIcon, WalletIcon } from "@/components/services/ServiceIcons";
import type { FeaturedService } from "@/types";

export interface ServiceCardData extends FeaturedService {
  /** Строка цены, уже посчитанная на сервере из siteConfig.services (см. services/page.tsx) */
  priceLabel?: string;
}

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
  const { image, title, description, schedule, priceLabel, details = [], note } = service;
  const hasMeta = Boolean(schedule || priceLabel || details.length > 0);

  return (
    <motion.article
      variants={fadeUpVariants}
      initial="hidden"
      whileInView="show"
      viewport={{ once: true, amount: 0.2 }}
      custom={delay}
      className="@container h-full"
    >
      {/* Без фото карточка получает мягкую подложку на всю высоту ячейки: в паре с карточкой
          с фото три строки текста иначе висят над пустотой. Бейдж — сверху, текст — снизу,
          на одном уровне с текстом соседней карточки. */}
      <div
        className={
          image
            ? "flex flex-col @min-[46rem]:flex-row @min-[46rem]:items-center gap-5 @min-[46rem]:gap-10"
            : "h-full flex flex-col rounded-2xl bg-accent-soft/45 p-6 md:p-8 @min-[46rem]:p-10"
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

        <div className={image ? "min-w-0 flex-1" : "min-w-0 flex-1 flex flex-col"}>
          {!image && statusLabel && (
            <div className="mb-4">
              <Badge label={statusLabel} onPhoto={false} />
            </div>
          )}

          <h3
            className={`text-2xl @min-[28rem]:text-[28px] font-semibold leading-snug text-balance break-words ${
              image ? "" : "mt-auto pt-8"
            }`}
          >
            {title}
          </h3>
          <p className="mt-3 text-base opacity-75 leading-relaxed max-w-[34rem]">{description}</p>

          {hasMeta && (
            <ul className="mt-5 flex flex-wrap items-center gap-x-5 gap-y-2 text-sm">
              {schedule && (
                <li className="flex items-center gap-2">
                  <ClockIcon className="w-[18px] h-[18px] shrink-0 text-accent" />
                  <span className="sr-only">Время работы: </span>
                  {schedule}
                </li>
              )}
              {priceLabel && (
                <li className="flex items-center gap-2 font-semibold">
                  <WalletIcon className="w-[18px] h-[18px] shrink-0 text-accent" />
                  <span className="sr-only">Стоимость: </span>
                  {priceLabel}
                </li>
              )}
              {details.map((detail) => (
                <li key={detail} className="flex items-center gap-2 opacity-80">
                  <span className="w-1 h-1 rounded-full bg-accent shrink-0" aria-hidden />
                  {detail}
                </li>
              ))}
            </ul>
          )}

          {note && <p className="mt-3 text-xs opacity-70 leading-relaxed">{note}</p>}
        </div>
      </div>
    </motion.article>
  );
}
