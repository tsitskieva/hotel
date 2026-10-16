"use client";

import Image from "next/image";
import { useState, type TouchEvent } from "react";
import { motion } from "motion/react";
import { ArrowLeftIcon, ArrowRightIcon } from "@/components/rooms-catalog/CatalogIcons";
import {
  REVIEWS_DESKTOP_QUERY,
  REVIEWS_PER_PAGE_DESKTOP as DESKTOP,
  REVIEWS_PER_PAGE_MOBILE as MOBILE,
  canGoNext,
  canGoPrev,
  isVisible,
  pageCount,
  pageOf,
  pageStart,
  stepPage,
} from "@/lib/reviewsPaging";
import type { ReviewCardView } from "@/lib/reviews";

/** Минимальный горизонтальный сдвиг пальца, который считается свайпом, и его перевес над вертикальным */
const SWIPE_MIN = 48;

function Stars({ rating }: { rating: number }) {
  return (
    <span className="inline-flex gap-0.5 text-accent" role="img" aria-label={`Оценка ${rating} из 5`}>
      {[1, 2, 3, 4, 5].map((star) => (
        <svg
          key={star}
          viewBox="0 0 20 20"
          className={`h-[18px] w-[18px] ${star <= rating ? "" : "opacity-25"}`}
          fill="currentColor"
          aria-hidden
        >
          <path d="M10 1.8l2.4 5.1 5.6.7-4.1 3.9 1 5.5L10 14.3 5.1 17l1-5.5L2 7.6l5.6-.7L10 1.8Z" />
        </svg>
      ))}
    </span>
  );
}

/**
 * Круглый аватар. Кадрирование — равномерное увеличение к лицу (портреты квадратные, лицо в центре), без деформации.
 * Инициал — только если аватара нет или именно этот файл не загрузился; соседние карточки это не затрагивает.
 */
function Avatar({ review }: { review: ReviewCardView }) {
  const [failed, setFailed] = useState(false);

  if (review.avatar && !failed) {
    return (
      <span className="relative block h-11 w-11 shrink-0 overflow-hidden rounded-full bg-accent-soft">
        {/* Имя автора стоит рядом, поэтому картинка декоративна */}
        <Image
          src={review.avatar}
          alt=""
          fill
          sizes="44px"
          className="origin-[50%_40%] scale-[1.2] object-cover object-[50%_40%]"
          onError={() => setFailed(true)}
        />
      </span>
    );
  }
  return (
    <span
      className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-accent-soft font-heading text-lg text-accent-deep"
      aria-hidden
    >
      {review.initial}
    </span>
  );
}

function Card({ review }: { review: ReviewCardView }) {
  return (
    <article className="flex h-full min-w-0 flex-col rounded-2xl border border-foreground/10 bg-card p-5 md:p-7">
      <div className="flex items-center justify-between gap-3">
        {review.rating ? <Stars rating={review.rating} /> : <span />}
        <span className="text-sm text-foreground/70">{review.date}</span>
      </div>
      <p className="mt-4 line-clamp-6 text-base leading-[1.5] text-foreground lg:line-clamp-7 lg:min-h-[5lh] xl:line-clamp-6">
        {review.text}
      </p>
      {/* mt-auto прижимает автора ко дну: карточки ряда одной высоты, а подписи на одной линии */}
      <div className="mt-auto pt-5">
        <div className="flex items-center gap-3 border-t border-foreground/10 pt-4">
          <Avatar review={review} />
          <div className="min-w-0">
            <p className="break-words font-medium leading-tight">{review.name}</p>
            {review.source && <p className="mt-0.5 break-words text-sm text-foreground/70">{review.source}</p>}
          </div>
        </div>
      </div>
    </article>
  );
}

const arrowClass =
  "flex h-10 w-10 items-center justify-center rounded-full border border-accent/40 text-accent transition " +
  "hover:bg-accent-soft/60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent " +
  "disabled:cursor-not-allowed disabled:opacity-35 disabled:hover:bg-transparent";

function Controls({
  total,
  perPage,
  index,
  onStep,
  className,
  noun,
}: {
  total: number;
  perPage: number;
  index: number;
  onStep: (direction: 1 | -1) => void;
  className: string;
  noun: { prev: string; next: string; status: string };
}) {
  const pages = pageCount(total, perPage);
  if (pages <= 1) return null;
  const current = pageOf(index, total, perPage);
  const start = pageStart(index, total, perPage);

  return (
    <div className={`items-center justify-center gap-4 ${className}`}>
      <button
        type="button"
        className={arrowClass}
        onClick={() => onStep(-1)}
        disabled={!canGoPrev(index, total, perPage)}
        aria-label={noun.prev}
      >
        <ArrowLeftIcon className="h-5 w-5" />
      </button>
      <div className="flex items-center gap-2" aria-hidden>
        {Array.from({ length: pages }, (_, page) => (
          <span
            key={page}
            className={`h-2 w-2 rounded-full transition-colors ${page === current ? "bg-accent" : "bg-foreground/20"}`}
          />
        ))}
      </div>
      <button
        type="button"
        className={arrowClass}
        onClick={() => onStep(1)}
        disabled={!canGoNext(index, total, perPage)}
        aria-label={noun.next}
      >
        <ArrowRightIcon className="h-5 w-5" />
      </button>
      <p className="sr-only" aria-live="polite">
        {perPage === 1
          ? `${noun.status} ${start + 1} из ${total}`
          : `${noun.status} ${start + 1}–${Math.min(start + perPage, total)} из ${total}`}
      </p>
    </div>
  );
}

/**
 * Ручное переключение без автопрокрутки и без клонов. Положение — индекс первого видимого отзыва.
 * От lg видна тройка (страница — floor(index / 3)), ниже — один отзыв; режим выбирает CSS, поэтому
 * сервер и браузер рисуют одно и то же, а скрытые карточки — `display: none` (не в Tab-порядке и не в
 * дереве доступности). Стрелки и индикатор двух режимов — два набора, показывается один.
 */
export function ReviewsCarousel({ reviews, className = "" }: { reviews: ReviewCardView[]; className?: string }) {
  const total = reviews.length;
  const [index, setIndex] = useState(0);
  const [moved, setMoved] = useState(false);
  const [touchStart, setTouchStart] = useState<{ x: number; y: number } | null>(null);

  const step = (perPage: number) => (direction: 1 | -1) => {
    setMoved(true);
    setIndex((current) => stepPage(current, total, perPage, direction));
  };

  const onTouchStart = (event: TouchEvent) => {
    const touch = event.touches[0];
    setTouchStart(touch ? { x: touch.clientX, y: touch.clientY } : null);
  };
  const onTouchEnd = (event: TouchEvent) => {
    const touch = event.changedTouches[0];
    if (!touchStart || !touch) return;
    const dx = touch.clientX - touchStart.x;
    const dy = touch.clientY - touchStart.y;
    setTouchStart(null);
    if (Math.abs(dx) < SWIPE_MIN || Math.abs(dx) < Math.abs(dy) * 1.5) return;
    step(window.matchMedia(REVIEWS_DESKTOP_QUERY).matches ? DESKTOP : MOBILE)(dx < 0 ? 1 : -1);
  };

  if (total === 0) return null;

  return (
    <div className={className} role="region" aria-roledescription="карусель" aria-label="Отзывы гостей">
      <motion.div
        // Новая страница плавно проявляется; на первой отрисовке анимации нет, иначе без JS отзывы остались бы невидимыми
        key={index}
        initial={moved ? { opacity: 0 } : false}
        animate={{ opacity: 1 }}
        transition={{ duration: 0.25 }}
        className="grid grid-cols-1 gap-5 lg:grid-cols-3 lg:gap-6"
        style={{ touchAction: "pan-y" }}
        onTouchStart={onTouchStart}
        onTouchEnd={onTouchEnd}
      >
        {reviews.map((review, cardIndex) => {
          const mobileVisible = isVisible(cardIndex, index, total, MOBILE);
          const desktopVisible = isVisible(cardIndex, index, total, DESKTOP);
          return (
            <div
              key={`${cardIndex}-${review.name}`}
              className={`min-w-0 ${mobileVisible ? "block" : "hidden"} ${desktopVisible ? "lg:block" : "lg:hidden"}`}
            >
              <Card review={review} />
            </div>
          );
        })}
      </motion.div>

      <Controls
        total={total}
        perPage={MOBILE}
        index={index}
        onStep={step(MOBILE)}
        className="mt-4 flex lg:hidden"
        noun={{ prev: "Предыдущий отзыв", next: "Следующий отзыв", status: "Отзыв" }}
      />
      <Controls
        total={total}
        perPage={DESKTOP}
        index={index}
        onStep={step(DESKTOP)}
        className="mt-5 hidden lg:flex"
        noun={{ prev: "Предыдущие отзывы", next: "Следующие отзывы", status: "Отзывы" }}
      />
    </div>
  );
}
