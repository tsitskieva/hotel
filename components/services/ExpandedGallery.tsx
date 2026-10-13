"use client";

import { AnimatePresence } from "motion/react";
import { useRef, useState } from "react";
import { CoverImage } from "@/components/layout/CoverImage";
import { RoomLightbox } from "@/components/rooms/RoomLightbox";
import type { ImageAsset } from "@/types";

/**
 * Галерея страницы расширенной услуги (C8): 3–8 фото в порядке владельца. Раскладка с md выбирается
 * автоматически по числу фото (владельцу настроек нет), без masonry и без «одинокой» картинки: сетка из
 * 12 колонок и двух рядов, у каждого фото — своя ширина в колонках (таблица LAYOUTS). Порядок кадров —
 * порядок владельца, первое фото — самое заметное.
 *
 *   3 — крупное слева и два меньших справа      6 — три в ряду, два ряда
 *   4 — 2×2                                      7 — три сверху и четыре снизу
 *   5 — крупное слева и четыре меньших справа    8 — четыре в ряду, два ряда
 *
 * На телефоне — лента, которая листается пальцем (нативная прокрутка с привязкой к кадру, без
 * библиотек). Кадр — кнопка: открывает общий просмотрщик фото сайта (стрелки, Escape, свайп, фокус
 * внутри окна), при закрытии фокус возвращается на кадр.
 */

interface Layout {
  /** Пропорции всей сетки с md: от неё зависит высота (при 12 колонках и двух рядах) */
  aspect: string;
  /** Место каждого кадра: ширина в колонках и, у крупного, два ряда */
  cells: string[];
}

const BIG = "md:col-span-6 md:row-span-2";
const HALF = "md:col-span-6";
const QUARTER = "md:col-span-3";
const THIRD = "md:col-span-4";

const LAYOUTS: Record<number, Layout> = {
  3: { aspect: "md:aspect-[5/2]", cells: [BIG, HALF, HALF] },
  4: { aspect: "md:aspect-[2/1]", cells: [HALF, HALF, HALF, HALF] },
  5: { aspect: "md:aspect-[5/2]", cells: [BIG, QUARTER, QUARTER, QUARTER, QUARTER] },
  6: { aspect: "md:aspect-[5/2]", cells: [THIRD, THIRD, THIRD, THIRD, THIRD, THIRD] },
  7: { aspect: "md:aspect-[5/2]", cells: [THIRD, THIRD, THIRD, QUARTER, QUARTER, QUARTER, QUARTER] },
  8: { aspect: "md:aspect-[5/2]", cells: Array<string>(8).fill(QUARTER) },
};

/** Запасная раскладка на случай числа вне 3–8 (запись такого не пропускает): три колонки, ряды по содержимому */
const FALLBACK: Layout = { aspect: "", cells: [] };

/** sizes по ширине ячейки: крупное и половина — до половины страницы, остальное — меньше */
const sizesOf = (cell: string | undefined) =>
  cell === BIG || cell === HALF ? "(min-width: 768px) 46vw, 78vw" : cell === THIRD ? "(min-width: 768px) 31vw, 78vw" : "(min-width: 768px) 24vw, 78vw";

export function ExpandedGallery({ photos, label }: { photos: ImageAsset[]; label: string }) {
  const [open, setOpen] = useState<number | null>(null);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const layout = LAYOUTS[photos.length] ?? FALLBACK;
  const composed = layout.cells.length === photos.length;

  return (
    <>
      <ul
        className={`-mx-6 flex snap-x snap-mandatory gap-3 overflow-x-auto px-6 pb-2 md:mx-0 md:gap-3 md:overflow-visible md:px-0 md:pb-0 lg:gap-4 ${
          composed ? `md:grid md:grid-cols-12 md:grid-rows-2 ${layout.aspect}` : "md:grid md:grid-cols-3"
        }`}
      >
        {photos.map((photo, index) => {
          const cell = composed ? layout.cells[index] : undefined;
          return (
            <li key={`${photo.src}-${index}`} className={`w-[78%] shrink-0 snap-start md:min-h-0 md:w-auto ${cell ?? ""}`}>
              <button
                type="button"
                onClick={(event) => {
                  trigger.current = event.currentTarget;
                  setOpen(index);
                }}
                aria-label={`Открыть фото ${index + 1} из ${photos.length}: ${photo.alt}`}
                className={`group relative block aspect-[4/3] w-full cursor-zoom-in overflow-hidden rounded-2xl focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-deep ${
                  composed ? "md:aspect-auto md:h-full" : "md:aspect-[4/3]"
                }`}
              >
                <CoverImage image={photo} sizes={sizesOf(cell)} />
                <span className="absolute inset-0 bg-black/0 transition-colors group-hover:bg-black/10" aria-hidden />
              </button>
            </li>
          );
        })}
      </ul>
      <AnimatePresence>
        {open !== null && (
          <RoomLightbox
            photos={photos}
            label={label}
            initialIndex={open}
            onClose={() => {
              setOpen(null);
              trigger.current?.focus();
            }}
          />
        )}
      </AnimatePresence>
    </>
  );
}
