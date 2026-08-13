"use client";

import Image from "next/image";
import Link from "next/link";
import { useState } from "react";
import { ArrowLeftIcon, ArrowRightIcon } from "@/components/rooms-catalog/CatalogIcons";

interface Props {
  images: string[];
  roomName: string;
  /** Ссылка на страницу номера с сохранением дат — по брифу клик по фото ведёт туда, а не в лайтбокс */
  href: string;
  /** Занятый номер: фото приглушается, но карточка остаётся полноценной */
  dimmed?: boolean;
  /** Первая карточка списка — это LCP страницы, её фото грузим сразу */
  priority?: boolean;
}

export function RoomCardPhotos({ images, roomName, href, dimmed = false, priority = false }: Props) {
  const [index, setIndex] = useState(0);

  const total = images.length;
  const go = (step: number) => setIndex((current) => (current + step + total) % total);

  return (
    <div className="group relative h-full w-full overflow-hidden bg-accent-soft/30">
      {/* Ссылка лежит поверх фото целиком: полноценная кнопка навигации внутри ссылки
          была бы невалидной разметкой, поэтому стрелки — соседи, а не вложенные элементы. */}
      <Link
        href={href}
        aria-label={`Подробнее о номере «${roomName}»`}
        className="absolute inset-0 z-10 focus-visible:outline-2 focus-visible:outline-offset-[-3px] focus-visible:outline-accent"
      >
        <Image
          key={images[index]}
          src={images[index]}
          alt={`${roomName} — фото ${index + 1} из ${total}`}
          fill
          unoptimized
          priority={priority && index === 0}
          sizes="(min-width: 768px) 45vw, 100vw"
          className={`object-cover transition-[transform,opacity] duration-500 group-hover:scale-[1.04] ${
            dimmed ? "opacity-60" : ""
          }`}
        />
      </Link>

      {total > 1 && (
        <div
          className="absolute bottom-3 left-3 z-20 flex items-center gap-1 rounded-full
            bg-black/55 text-white text-xs backdrop-blur-sm px-1"
        >
          <button
            type="button"
            onClick={() => go(-1)}
            aria-label="Предыдущее фото"
            className="p-1.5 rounded-full hover:bg-white/15 transition"
          >
            <ArrowLeftIcon className="w-4 h-4" />
          </button>
          <span className="tabular-nums px-1 select-none" aria-live="polite">
            {index + 1} / {total}
          </span>
          <button
            type="button"
            onClick={() => go(1)}
            aria-label="Следующее фото"
            className="p-1.5 rounded-full hover:bg-white/15 transition"
          >
            <ArrowRightIcon className="w-4 h-4" />
          </button>
        </div>
      )}
    </div>
  );
}
