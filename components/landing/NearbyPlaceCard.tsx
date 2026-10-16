"use client";

import Image from "next/image";
import Link from "next/link";
import type { LeisurePlaceView } from "@/types/leisure";

/**
 * Карточка блока «Идеи для вашего отдыха» на главной. Вид прежний, источник — объект каталога «Чем заняться»
 * (lib/homeLeisure.ts). «Подробнее →» — единственный интерактивный элемент, растянутый на всю карточку: он открывает то же окно
 * подробностей, что и каталог, а у объекта со связанной страницей — ведёт на неё (ссылка приоритетнее окна).
 * Подпись над названием — основная категория и первый факт карточки («Экскурсии и гид · около 1,5 ч на машине»).
 */
export function NearbyPlaceCard({ place, onOpen }: { place: LeisurePlaceView; onOpen: (place: LeisurePlaceView, opener: HTMLElement) => void }) {
  const photo = place.photos[0];
  const caption = [place.categoryLabel, place.cardFacts[0]?.value].filter(Boolean).join(" · ");
  const action =
    "mt-4 shrink-0 inline-flex items-center gap-1.5 text-sm text-accent hover:text-accent/70 transition w-fit cursor-pointer outline-none after:absolute after:inset-0 after:content-['']";
  const arrow = (
    <span aria-hidden className="transition-transform duration-300 group-hover:translate-x-1">
      →
    </span>
  );

  return (
    <div
      className="group relative flex flex-col lg:flex-row lg:h-72 h-full w-full rounded-2xl border
        border-accent/25 overflow-hidden bg-surface-warm hover:border-accent/45
        transition-colors has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-accent"
    >
      {photo && (
        <div className="relative h-48 lg:h-full lg:w-[40%] shrink-0 overflow-hidden">
          <Image
            src={photo.src}
            alt={photo.alt}
            fill
            sizes="(min-width: 1024px) 28rem, 85vw"
            className="object-cover transition-transform duration-500 ease-out group-hover:scale-[1.03]"
            style={photo.focal ? { objectPosition: photo.focal } : undefined}
          />
        </div>
      )}

      <div className="flex-1 min-w-0 p-7 flex flex-col lg:h-full">
        <div className="flex-1 flex flex-col justify-center">
          <p className="uppercase tracking-wide text-xs text-accent/90 mb-2">{caption}</p>
          <h3 className="text-xl font-semibold mb-2 text-balance break-words">{place.title}</h3>
          <p className="text-sm text-background/80 line-clamp-4">{place.summary}</p>
        </div>
        {place.cardHref ? (
          <Link href={place.cardHref} aria-label={`Подробнее: ${place.title}`} className={action}>
            Подробнее
            {arrow}
          </Link>
        ) : (
          <button type="button" onClick={(event) => onOpen(place, event.currentTarget)} aria-label={`Подробнее: ${place.title}`} className={action}>
            Подробнее
            {arrow}
          </button>
        )}
      </div>
    </div>
  );
}
