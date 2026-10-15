"use client";

import { useRef, useState } from "react";
import { AnimatePresence } from "motion/react";
import { CoverImage } from "@/components/layout/CoverImage";
import { RoomLightbox } from "@/components/rooms/RoomLightbox";
import { Reveal } from "@/components/about/Reveal";
import { SECTION_GAP_WIDE } from "@/components/about/spacing";
import { GALLERY_GRID_CLASS, galleryTiles } from "@/components/about/galleryLayout";
import type { AboutGalleryView } from "@/lib/aboutPage";

interface Props {
  heading: string;
  allLabel: string;
  view: AboutGalleryView;
}

/**
 * Фотогалерея /about: компактная мозаика из четырёх–пяти кадров (одна крупная плитка и меньшие) и
 * полный набор в просмотре. Любая плитка открывает ВЕСЬ набор сразу с выбранного кадра, «Смотреть все
 * фото» — с первого; кнопки нет, если смотреть, кроме видимого, нечего. Просмотр — общий RoomLightbox
 * (полноэкранный, поверх шапки и карты: портал в body с z-[100]), та же логика, что у галерей номеров.
 * Адрес страницы при просмотре не меняется. Закрытие возвращает фокус на элемент, с которого открыли.
 */
export function AboutGallery({ heading, allLabel, view }: Props) {
  const tiles = galleryTiles(view.preview.length);
  const [openIndex, setOpenIndex] = useState<number | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);

  function open(index: number, trigger: HTMLButtonElement) {
    triggerRef.current = trigger;
    setOpenIndex(index);
  }

  function close() {
    setOpenIndex(null);
    triggerRef.current?.focus();
  }

  return (
    <section aria-labelledby="about-gallery-heading" className={`px-6 md:px-12 ${SECTION_GAP_WIDE}`}>
      <div className="max-w-[var(--container-width)] mx-auto">
        <div className="mb-4 flex flex-wrap items-end justify-between gap-x-4 gap-y-1 md:mb-6">
          <h2 id="about-gallery-heading" className="text-3xl md:text-4xl font-semibold">
            {heading}
          </h2>
          {view.hasMore && (
            <button
              type="button"
              onClick={(event) => open(0, event.currentTarget)}
              aria-haspopup="dialog"
              className="group ml-auto shrink-0 inline-flex items-center gap-2 rounded-sm pb-1 text-sm font-medium md:text-base
                hover:text-accent-deep focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-accent"
            >
              {allLabel}
              <span aria-hidden className="transition-transform duration-300 group-hover:translate-x-1">
                →
              </span>
            </button>
          )}
        </div>

        <div className={GALLERY_GRID_CLASS}>
          {view.preview.map((image, index) => (
            <Reveal key={image.src} delay={(index % 4) * 0.05} className={`min-w-0 ${tiles[index]!.className}`}>
              <button
                type="button"
                onClick={(event) => open(index, event.currentTarget)}
                aria-haspopup="dialog"
                className="group relative block h-full w-full overflow-hidden rounded-2xl cursor-zoom-in
                  focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
              >
                <CoverImage
                  image={image}
                  sizes={tiles[index]!.sizes}
                  className="transition-transform duration-500 ease-out group-hover:scale-[1.03]"
                />
              </button>
            </Reveal>
          ))}
        </div>
      </div>

      <AnimatePresence>
        {openIndex !== null && (
          <RoomLightbox photos={view.all} label={heading} initialIndex={openIndex} onClose={close} />
        )}
      </AnimatePresence>
    </section>
  );
}
