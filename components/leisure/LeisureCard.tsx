"use client";

import Link from "next/link";
import { CoverImage } from "@/components/layout/CoverImage";
import { ArrowRightIcon } from "@/components/services/ServiceIcons";
import { leisureFactIcons } from "@/components/leisure/LeisureIcons";
import type { LeisurePlaceView } from "@/types/leisure";

/**
 * Карточка объекта в каталоге: фото (главный элемент), основная категория, название (2–3 строки без поломки карточки), не
 * больше двух коротких фактов и компактное описание. Вся карточка — одно действие: окно подробностей (кнопка-заголовок) или
 * связанная страница сайта (ссылка-заголовок, она приоритетнее окна, когда существует и доступна). Интерактивный элемент один,
 * растянутый на карточку (after:absolute): вложенных кнопок и ссылок нет. Высоту ряда выравнивает сетка.
 */
export function LeisureCard({ place, onOpen, eager = false }: { place: LeisurePlaceView; onOpen: (place: LeisurePlaceView, opener: HTMLElement) => void; eager?: boolean }) {
  const photo = place.photos[0];
  const stretched = "text-left outline-none after:absolute after:inset-0 after:content-['']";

  return (
    <article
      className="group relative flex h-full flex-col overflow-hidden rounded-2xl border border-foreground/10 bg-card shadow-sm transition hover:border-accent/40 hover:shadow-md
        has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-accent"
    >
      {photo && (
        <div className="relative aspect-[4/3] shrink-0 overflow-hidden">
          <CoverImage image={photo} eager={eager} sizes="(min-width: 1024px) 26rem, (min-width: 640px) 50vw, 100vw" className="transition-transform duration-500 ease-out group-hover:scale-[1.03]" />
          <span className="absolute bottom-3 left-3 rounded-full bg-background/95 px-3 py-1 text-xs font-medium text-foreground shadow-sm">{place.categoryLabel}</span>
        </div>
      )}
      <div className="flex min-h-0 flex-1 flex-col p-5">
        <h3 className="text-xl font-semibold leading-snug text-balance break-words">
          {place.cardHref ? (
            <Link href={place.cardHref} className={stretched}>
              {place.title}
            </Link>
          ) : (
            <button type="button" onClick={(event) => onOpen(place, event.currentTarget)} className={stretched}>
              {place.title}
            </button>
          )}
        </h3>

        {place.cardFacts.length > 0 && (
          <ul className="mt-3 flex flex-wrap gap-x-4 gap-y-1.5 text-sm text-foreground/75">
            {place.cardFacts.map((fact) => {
              const Icon = leisureFactIcons[fact.type];
              return (
                <li key={`${fact.type}-${fact.value}`} className="flex min-w-0 items-center gap-1.5">
                  <Icon className="h-4 w-4 shrink-0 text-accent" />
                  <span className="min-w-0 break-words">{fact.value}</span>
                </li>
              );
            })}
          </ul>
        )}

        <p className="mt-3 line-clamp-3 break-words text-sm leading-relaxed text-foreground/75">{place.summary}</p>

        <span
          aria-hidden
          className="mt-auto flex h-9 w-9 shrink-0 items-center justify-center self-end rounded-full border border-foreground/15 text-foreground/70 transition group-hover:border-accent/50 group-hover:text-accent"
        >
          <ArrowRightIcon className="h-4 w-4" />
        </span>
      </div>
    </article>
  );
}
