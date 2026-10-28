"use client";

import { useId } from "react";
import { motion, useReducedMotion } from "motion/react";
import { formatPrice } from "@/components/booking/formatting";
import { imageMaskVariants } from "@/components/landing/motionVariants";
import { RoomCardGallery } from "@/components/room-card/RoomCardGallery";
import { RoomCardLink } from "@/components/room-card/RoomCardLink";
import { RoomCardSpecsColumns } from "@/components/room-card/RoomCardSpecsColumns";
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
 *   поэтому низ колонок совпадает при любой длине текста (кадр задаёт минимум, не точный размер);
 * - `alternative` — «Другие номера» на странице номера: невысокий кадр на всех ширинах, меньше
 *   название и цена; карточки в паре равны по высоте, цена и ссылка прижаты к низу.
 */
export type RoomCollectionCardVariant = "single" | "pair" | "featured" | "compact" | "alternative";

/**
 * Кадр ниже lg: чем шире столбик, тем панорамнее, — высота фото держится около 180–310 px, и три
 * карточки во всю ширину планшета не превращаются в баннеры
 */
const stackedImage = "aspect-[3/2] min-[480px]:aspect-[2/1] sm:aspect-[5/2] md:aspect-[3/1]";

const imageClass: Record<RoomCollectionCardVariant, string> = {
  // Панорамный кадр на десктопе: на всю ширину фото 3:1 — около 300–430 px высоты, а не баннер
  single: `${stackedImage} lg:aspect-[3/1]`,
  pair: `${stackedImage} lg:aspect-[2/1]`,
  featured: `${stackedImage} lg:aspect-[5/2] lg:grow`,
  compact: `${stackedImage} lg:aspect-[7/2] lg:grow`,
  // Низкий кадр вместо столбика главной: две карточки — около 140–240 px высоты фото на любой ширине
  alternative: "aspect-[2/1] md:aspect-[3/1] lg:aspect-[5/2]",
};

/** Ширина фото для оптимизатора (C7): ниже lg — столбик во всю ширину, с lg — доля колонки варианта */
const imageSizes: Record<RoomCollectionCardVariant, string> = {
  single: "100vw",
  pair: "(min-width: 1024px) 50vw, 100vw",
  featured: "(min-width: 1024px) 60vw, 100vw",
  compact: "(min-width: 1024px) 40vw, 100vw",
  alternative: "(min-width: 1024px) 50vw, 100vw",
};

/** Лишнюю высоту в схеме 1+2 забирает фото, иначе — текстовая часть (цена и ссылка уходят к низу) */
const bodyClass: Record<RoomCollectionCardVariant, string> = {
  single: "grow",
  pair: "grow",
  featured: "grow lg:grow-0",
  compact: "grow lg:grow-0",
  alternative: "grow pb-4 md:pb-5",
};

/**
 * Рамка карточки. Витрина главной — без рамки (фото и текст на фоне страницы); `alternative` —
 * общая карточка, как в каталоге /rooms (`RoomCard`): фон `bg-card`, тонкая граница, радиус 16 px,
 * без тени. `overflow-hidden` нет намеренно: он обрезал бы контур фокуса у ссылок — верхние углы
 * скругляет само фото.
 */
const articleClass: Record<RoomCollectionCardVariant, string> = {
  single: "",
  pair: "",
  featured: "",
  compact: "",
  alternative: "rounded-2xl border border-black/8 bg-card",
};

/** Скругление кадра: у витрины — все углы, у карточки с рамкой — только верхние, по внутреннему краю границы */
const photoRadius: Record<RoomCollectionCardVariant, string> = {
  single: "rounded-2xl",
  pair: "rounded-2xl",
  featured: "rounded-2xl",
  compact: "rounded-2xl",
  alternative: "rounded-t-[calc(1rem-1px)]",
};

const titleClass: Record<RoomCollectionCardVariant, string> = {
  single: "text-2xl md:text-3xl",
  pair: "text-2xl md:text-3xl",
  featured: "text-2xl md:text-3xl",
  compact: "text-2xl md:text-3xl lg:text-xl",
  alternative: "text-xl md:text-2xl",
};

const priceClass: Record<RoomCollectionCardVariant, string> = {
  single: "text-xl",
  pair: "text-xl",
  featured: "text-xl",
  compact: "text-xl lg:text-lg",
  alternative: "text-lg",
};

/**
 * Карточка категории на главной — витрина, а не каталог: фото, капсула владельца, название, до трёх
 * характеристик, цена «от» за ночь и ссылка на страницу номера. Без дат, наличия, подборки и
 * действий бронирования. Пустые необязательные части не выводятся и места не занимают.
 * Ссылки на страницу номера — фото (только мышью, вне порядка табуляции), название и «Подробнее».
 * `carryStay` — дописывать в эти ссылки даты и гостей из адреса текущей страницы в момент клика
 * (`RoomCardLink`): для «Другие номера» на странице номера, где `href` их не содержит. Главная — без.
 */
export function RoomCollectionCard({
  room,
  variant,
  carryStay = false,
}: {
  room: ResolvedRoom;
  variant: RoomCollectionCardVariant;
  carryStay?: boolean;
}) {
  const prefersReducedMotion = useReducedMotion();
  const titleId = useId();
  const href = `/rooms/${room.slug}`;
  const capsule = room.contextLabel.trim();
  const specs = room.cardSpecs.slice(0, HOME_SPECS_MAX);

  return (
    <article aria-labelledby={titleId} className={`flex min-w-0 flex-1 flex-col ${articleClass[variant]}`}>
      <motion.div
        variants={imageMaskVariants}
        custom={prefersReducedMotion}
        className={`relative shrink-0 overflow-hidden ${photoRadius[variant]} bg-accent-soft/30 ${imageClass[variant]}`}
      >
        {/* Общая галерея карточки /rooms: фото — дубль ссылки названия для мыши (вне табуляции),
            точки не открывают страницу. Заглушка вместо фото — одно «фото» без управления */}
        <RoomCardGallery
          images={room.photos.length > 0 ? room.photos : [{ src: room.photo, alt: null }]}
          roomName={room.name}
          href={href}
          carryStay={carryStay}
          dimmed={false}
          priority={false}
          sizes={imageSizes[variant]}
        />
      </motion.div>

      <div className={`flex flex-col px-4 pt-4 md:px-6 ${bodyClass[variant]}`}>
        {capsule && (
          <span className="mb-2 self-start rounded-full bg-accent-soft/70 px-3 py-1 text-xs font-medium text-accent-deep">
            {capsule}
          </span>
        )}
        <h3 id={titleId} className={`font-semibold leading-tight break-words ${titleClass[variant]}`}>
          <RoomCardLink href={href} carryStay={carryStay} className="transition hover:text-accent">
            {room.name}
          </RoomCardLink>
        </h3>

        {specs.length > 0 && <RoomCardSpecsColumns specs={specs} variant="home" />}

        <div className="mt-auto flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 pt-4">
          <p className={`font-semibold whitespace-nowrap ${priceClass[variant]}`}>
            от {formatPrice(room.pricePerNight)}
            <span className="text-sm font-normal opacity-60"> /ночь</span>
          </p>
          {/* Одинаковые подписи у всех карточек — к какому номеру ведёт, слышно по названию */}
          <RoomCardLink
            href={href}
            carryStay={carryStay}
            aria-describedby={titleId}
            className="text-sm whitespace-nowrap opacity-70 transition hover:text-accent hover:opacity-100"
          >
            Подробнее о номере →
          </RoomCardLink>
        </div>
      </div>
    </article>
  );
}
