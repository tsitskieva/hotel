"use client";

import { useRef, useState } from "react";
import { AnimatePresence } from "motion/react";
import { CoverImage } from "@/components/layout/CoverImage";
import { RoomLightbox } from "@/components/rooms/RoomLightbox";
import { Reveal } from "@/components/about/Reveal";
import { restaurantGalleryLayout } from "@/components/restaurant/galleryLayout";
import { SECTION_GAP_WIDE } from "@/components/restaurant/spacing";
import type { RestaurantGalleryView } from "@/lib/restaurantPage";

interface Props {
  heading: string;
  allLabel: string;
  view: RestaurantGalleryView;
}

/**
 * Фотогалерея ресторана: на странице до пяти превью, полный набор (до 30) — в общем просмотре RoomLightbox (полноэкранный,
 * поверх шапки: портал в body с z-[100]; стрелки, свайп, счётчик, миниатюры, Escape, возврат фокуса). Любая плитка открывает
 * ВЕСЬ набор с выбранного кадра, «Смотреть все фото» — с первого; кнопки нет, если смотреть, кроме видимого, нечего. При одном
 * кадре просмотр без стрелок, счётчика и ленты (RoomLightbox). Адрес страницы при просмотре не меняется.
 */
export function RestaurantGallery({ heading, allLabel, view }: Props) {
  const layout = restaurantGalleryLayout(view.preview.length);
  const [openIndex, setOpenIndex] = useState<number | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  if (!layout) return null;

  function open(index: number, trigger: HTMLButtonElement) {
    triggerRef.current = trigger;
    setOpenIndex(index);
  }

  function close() {
    setOpenIndex(null);
    triggerRef.current?.focus();
  }

  return (
    <section aria-labelledby="restaurant-gallery-heading" className={`px-6 md:px-12 ${SECTION_GAP_WIDE}`}>
      <div className="mx-auto max-w-[var(--container-width)]">
        <div className="mb-4 flex flex-wrap items-end justify-between gap-x-4 gap-y-1 md:mb-6">
          <h2 id="restaurant-gallery-heading" className="text-3xl font-semibold md:text-4xl">
            {heading}
          </h2>
          {view.hasMore && (
            <button
              type="button"
              onClick={(event) => open(0, event.currentTarget)}
              aria-haspopup="dialog"
              className="group ml-auto inline-flex shrink-0 items-center gap-2 rounded-sm pb-1 text-sm font-medium hover:text-accent-deep md:text-base
                focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-accent"
            >
              {allLabel}
              <span aria-hidden className="transition-transform duration-300 group-hover:translate-x-1">
                →
              </span>
            </button>
          )}
        </div>

        <div className={layout.grid}>
          {view.preview.map((image, index) => (
            <Reveal key={image.src} delay={(index % 4) * 0.05} className={`min-w-0 ${layout.tiles[index]!.className}`}>
              <button
                type="button"
                onClick={(event) => open(index, event.currentTarget)}
                aria-haspopup="dialog"
                className="group relative block h-full w-full cursor-zoom-in overflow-hidden rounded-2xl
                  focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
              >
                <CoverImage image={image} sizes={layout.tiles[index]!.sizes} className="transition-transform duration-500 ease-out group-hover:scale-[1.03]" />
              </button>
            </Reveal>
          ))}
        </div>
      </div>

      <AnimatePresence>{openIndex !== null && <RoomLightbox photos={view.all} label={heading} initialIndex={openIndex} onClose={close} />}</AnimatePresence>
    </section>
  );
}
