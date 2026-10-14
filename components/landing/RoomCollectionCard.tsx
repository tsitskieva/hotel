"use client";

import Image from "next/image";
import Link from "next/link";
import { useId } from "react";
import { motion, useReducedMotion } from "motion/react";
import { formatPrice } from "@/components/booking/formatting";
import { roomCardSpecIcons } from "@/components/room-card/RoomCardIcons";
import { imageMaskVariants } from "@/components/landing/motionVariants";
import { isSvg, roomPhotoAlt } from "@/lib/roomPhotos";
import type { ResolvedRoom } from "@/types";

/** Сколько характеристик на главной: первые в порядке владельца, остальные — на странице номера */
const HOME_SPECS_MAX = 3;

/**
 * Место карточки в раскладке десктопа (с lg). Ниже lg все карточки равноправны и одного вида —
 * столбик во всю ширину; вариант меняет только десктоп. Состав у всех один, различаются кадр фото
 * и размер названия:
 * - `single` — единственная категория: панорамный кадр, чтобы блок не стал баннером;
 * - `pair` — две категории 50/50: кадр фиксированный, цена и ссылка прижаты к низу;
 * - `featured` / `compact` — схема 1+2: фото растягивается и забирает разницу высот колонок,
 *   поэтому низ колонок совпадает при любой длине текста (кадр задаёт минимум, не точный размер).
 */
export type RoomCollectionCardVariant = "single" | "pair" | "featured" | "compact";

/**
 * Кадр ниже lg: чем шире столбик, тем панорамнее, — высота фото держится около 180–310 px, и три
 * карточки во всю ширину планшета не превращаются в баннеры
 */
const stackedImage = "aspect-[3/2] min-[480px]:aspect-[2/1] sm:aspect-[5/2] md:aspect-[3/1]";

const imageClass: Record<RoomCollectionCardVariant, string> = {
  // Панорамный кадр на десктопе: на всю ширину фото 3:1 — около 300–430 px высоты, а не баннер
  single: `${stackedImage} lg:aspect-[3/1]`,
  pair: `${stackedImage} lg:aspect-[2/1]`,
  featured: `${stackedImage} lg:aspect-[2/1] lg:grow`,
  compact: `${stackedImage} lg:aspect-[3/1] lg:grow`,
};

/** Ширина фото для оптимизатора (C7): ниже lg — столбик во всю ширину, с lg — доля колонки варианта */
const imageSizes: Record<RoomCollectionCardVariant, string> = {
  single: "100vw",
  pair: "(min-width: 1024px) 50vw, 100vw",
  featured: "(min-width: 1024px) 60vw, 100vw",
  compact: "(min-width: 1024px) 40vw, 100vw",
};

/** Лишнюю высоту в схеме 1+2 забирает фото, иначе — текстовая часть (цена и ссылка уходят к низу) */
const bodyClass: Record<RoomCollectionCardVariant, string> = {
  single: "grow",
  pair: "grow",
  featured: "grow lg:grow-0",
  compact: "grow lg:grow-0",
};

const titleClass: Record<RoomCollectionCardVariant, string> = {
  single: "text-2xl md:text-3xl",
  pair: "text-2xl md:text-3xl",
  featured: "text-2xl md:text-3xl",
  compact: "text-2xl md:text-3xl lg:text-xl",
};

const priceClass: Record<RoomCollectionCardVariant, string> = {
  single: "text-xl",
  pair: "text-xl",
  featured: "text-xl",
  compact: "text-xl lg:text-lg",
};

/**
 * Карточка категории на главной — витрина, а не каталог: фото, капсула владельца, название, до трёх
 * характеристик, цена «от» за ночь и ссылка на страницу номера. Без дат, наличия, подборки и
 * действий бронирования. Пустые необязательные части не выводятся и места не занимают.
 * Ссылки на страницу номера — фото (только мышью, вне порядка табуляции), название и «Подробнее».
 */
export function RoomCollectionCard({ room, variant }: { room: ResolvedRoom; variant: RoomCollectionCardVariant }) {
  const prefersReducedMotion = useReducedMotion();
  const titleId = useId();
  const href = `/rooms/${room.slug}`;
  const capsule = room.contextLabel.trim();
  const specs = room.cardSpecs.slice(0, HOME_SPECS_MAX);

  return (
    <article aria-labelledby={titleId} className="flex min-w-0 flex-1 flex-col">
      <motion.div
        variants={imageMaskVariants}
        custom={prefersReducedMotion}
        className={`relative shrink-0 overflow-hidden rounded-2xl bg-accent-soft/30 ${imageClass[variant]}`}
      >
        {/* Дубль ссылки названия для мыши: скрыт от клавиатуры и чтения с экрана */}
        <Link href={href} tabIndex={-1} aria-hidden className="absolute inset-0 block">
          {/* Заглушка вместо фото — не изображение номера: без подписи и без оптимизатора (SVG) */}
          <Image
            src={room.photo}
            alt={room.hasPhotos ? roomPhotoAlt(room.photos[0], room.name) : ""}
            fill
            unoptimized={isSvg(room.photo)}
            sizes={imageSizes[variant]}
            className="object-cover"
          />
        </Link>
      </motion.div>

      <div className={`flex flex-col pt-4 ${bodyClass[variant]}`}>
        {capsule && (
          <span className="mb-2 self-start rounded-full bg-accent-soft/70 px-3 py-1 text-xs font-medium text-accent-deep">
            {capsule}
          </span>
        )}
        <h3 id={titleId} className={`font-semibold leading-tight break-words ${titleClass[variant]}`}>
          <Link href={href} className="transition hover:text-accent">
            {room.name}
          </Link>
        </h3>

        {specs.length > 0 && (
          <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1.5 text-sm text-foreground/75">
            {specs.map((spec) => {
              const Icon = roomCardSpecIcons[spec.key];
              return (
                <li key={spec.key} className="flex min-w-0 items-start gap-1.5">
                  <Icon aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-accent" />
                  {/* Подпись типа на карточке не пишем — иконки достаточно глазу; голосом — с подписью */}
                  <span className="min-w-0 break-words leading-snug">
                    <span className="sr-only">{spec.label}: </span>
                    {spec.value}
                  </span>
                </li>
              );
            })}
          </ul>
        )}

        <div className="mt-auto flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 pt-4">
          <p className={`font-semibold whitespace-nowrap ${priceClass[variant]}`}>
            от {formatPrice(room.pricePerNight)}
            <span className="text-sm font-normal opacity-60"> /ночь</span>
          </p>
          {/* Одинаковые подписи у всех карточек — к какому номеру ведёт, слышно по названию */}
          <Link
            href={href}
            aria-describedby={titleId}
            className="text-sm whitespace-nowrap opacity-70 transition hover:text-accent hover:opacity-100"
          >
            Подробнее о номере →
          </Link>
        </div>
      </div>
    </article>
  );
}
