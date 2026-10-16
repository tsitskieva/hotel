"use client";

import { useRef, useState, type PointerEvent } from "react";
import { CoverImage } from "@/components/layout/CoverImage";
import { ArrowRightIcon } from "@/components/services/ServiceIcons";
import { Button } from "@/components/ui/Button";
import { leisureFactIcons } from "@/components/leisure/LeisureIcons";
import type { LeisurePageTexts, LeisurePlaceView } from "@/types/leisure";

/**
 * Содержимое подробностей места: галерея, категория, название, полный текст, до четырёх фактов,
 * особенности и не больше одной кнопки. Одно на два места показа — окно (LeisurePopupDialog) и второй экран
 * полноэкранной карты на телефоне (LeisureMapSection): тексты и поведение галереи не расходятся.
 *
 * Фото: весь список места по порядку, при каждом показе — с первого; «Предыдущее/Следующее» (на границе
 * кнопка неактивна, список не зациклен), счётчик «1 / 3» и на телефоне горизонтальный свайп. Нет фото —
 * колонка текста без изображения. Поведение повторяет окно услуг (components/services/ServicePopup.tsx).
 */

const SWIPE_MIN_PX = 40;
const SWIPE_AXIS_RATIO = 1.5;

const GALLERY_BUTTON =
  "absolute top-1/2 z-10 inline-flex h-11 w-11 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full bg-background/90 text-2xl leading-none shadow-sm transition " +
  "hover:bg-accent-soft focus-visible:outline-2 focus-visible:outline-accent disabled:cursor-default disabled:opacity-40 disabled:hover:bg-background/90";

type Labels = LeisurePageTexts["popup"];

export function LeisureDetails({
  place,
  labels,
  titleId,
  split,
  headingRef,
}: {
  place: LeisurePlaceView;
  labels: Labels;
  titleId: string;
  /** С lg фото слева, текст справа (окно); иначе всё в одну колонку (экран карты) */
  split: boolean;
  /** Заголовок принимает фокус при показе экрана (второй экран карты) */
  headingRef?: React.Ref<HTMLHeadingElement>;
}) {
  const photos = place.photos;
  const [index, setIndex] = useState(0);
  const last = photos.length - 1;
  const position = Math.min(index, Math.max(last, 0));
  const image = photos[position];
  const gallery = photos.length > 1;
  const previousButton = useRef<HTMLButtonElement>(null);
  const nextButton = useRef<HTMLButtonElement>(null);
  const swipe = useRef<{ x: number; y: number; id: number } | null>(null);
  const positionLabel = labels.photoPositionLabel.replace("{current}", String(position + 1)).replace("{total}", String(photos.length));

  /** Шаг по списку без зацикливания. Нажатая кнопка на границе становится неактивной — фокус переходит к соседней */
  function step(delta: -1 | 1) {
    const next = position + delta;
    if (next < 0 || next > last) return;
    if (delta < 0 && next === 0) nextButton.current?.focus();
    if (delta > 0 && next === last) previousButton.current?.focus();
    setIndex(next);
  }

  // Свайп только пальцем/пером; вертикальный жест забирает браузер (touch-pan-y) и присылает pointercancel
  function swipeStart(event: PointerEvent) {
    if (!gallery || event.pointerType === "mouse") return;
    swipe.current = { x: event.clientX, y: event.clientY, id: event.pointerId };
  }
  function swipeEnd(event: PointerEvent) {
    const start = swipe.current;
    swipe.current = null;
    if (!start || start.id !== event.pointerId) return;
    const dx = event.clientX - start.x;
    const dy = event.clientY - start.y;
    if (Math.abs(dx) >= SWIPE_MIN_PX && Math.abs(dx) > Math.abs(dy) * SWIPE_AXIS_RATIO) step(dx < 0 ? 1 : -1);
  }

  const action = place.cta;
  const rootClass = split
    ? `min-h-0 overflow-y-auto overscroll-contain ${image ? "lg:flex lg:overflow-hidden" : ""}`
    : "min-h-0 flex-1 overflow-y-auto overscroll-contain";

  return (
    <div className={rootClass}>
      {image && (
        // Фото над текстом не выше трети экрана — иначе на планшете текст уходит под сгиб
        <div
          onPointerDown={swipeStart}
          onPointerUp={swipeEnd}
          onPointerCancel={() => (swipe.current = null)}
          className={`relative aspect-[16/10] max-h-[36dvh] w-full ${
            split ? "lg:aspect-auto lg:max-h-none lg:min-h-[28rem] lg:w-[46%] lg:shrink-0" : ""
          } ${gallery ? "touch-pan-y" : ""}`}
        >
          {/* key: у каждого фото своё состояние загрузки — упавшее не должно заслонять следующее */}
          <CoverImage key={image.src} image={image} sizes="(min-width: 1024px) 28rem, (min-width: 640px) 38rem, 100vw" />
          {gallery && (
            <>
              <button ref={previousButton} type="button" onClick={() => step(-1)} disabled={position === 0} aria-label={labels.previousPhotoLabel} className={GALLERY_BUTTON + " left-3"}>
                <span aria-hidden>‹</span>
              </button>
              <button ref={nextButton} type="button" onClick={() => step(1)} disabled={position === last} aria-label={labels.nextPhotoLabel} className={GALLERY_BUTTON + " right-3"}>
                <span aria-hidden>›</span>
              </button>
              <span
                aria-hidden
                className="pointer-events-none absolute bottom-3 left-1/2 z-10 -translate-x-1/2 rounded-full bg-black/60 px-3 py-1 text-xs font-medium tabular-nums text-white"
              >
                {position + 1} / {photos.length}
              </span>
              {/* Положение для чтения с экрана: объявляется при каждой смене фото */}
              <p role="status" className="sr-only">
                {positionLabel}
              </p>
            </>
          )}
        </div>
      )}

      <div
        className={`px-5 pb-[max(1.5rem,env(safe-area-inset-bottom))] pt-4 sm:px-8 sm:pb-8 ${
          split ? (image ? "sm:pt-7 lg:min-h-0 lg:flex-1 lg:overflow-y-auto lg:overscroll-contain lg:px-10 lg:pt-10" : "pt-1 sm:pt-8") : "sm:pt-6"
        }`}
      >
        <span className="mb-4 inline-block rounded-full bg-card px-3 py-1 text-[11px] font-semibold uppercase tracking-wide text-accent-deep">
          {place.categoryLabel}
        </span>
        <h2
          id={titleId}
          ref={headingRef}
          tabIndex={-1}
          className={`text-2xl font-semibold leading-snug text-balance break-words outline-none sm:text-[28px] ${split ? (image ? "lg:pr-10" : "sm:pr-12") : ""}`}
        >
          {place.title}
        </h2>
        <p className="mt-4 whitespace-pre-line break-words text-base leading-relaxed opacity-80">{place.description}</p>

        {place.facts.length > 0 && (
          <ul className="mt-6 flex flex-col gap-4 border-t border-foreground/10 pt-6">
            {place.facts.map((fact) => {
              const Icon = leisureFactIcons[fact.type];
              return (
                <li key={fact.type} className="flex min-w-0 items-start gap-3">
                  <Icon className="mt-0.5 h-5 w-5 shrink-0 text-accent" />
                  <div className="min-w-0">
                    <p className="text-xs uppercase tracking-wide opacity-60">{fact.label}</p>
                    <p className="mt-0.5 break-words text-[15px] leading-snug">{fact.value}</p>
                  </div>
                </li>
              );
            })}
          </ul>
        )}

        {place.note && <p className="mt-5 break-words text-sm leading-relaxed text-foreground/70">{place.note}</p>}

        {action && (
          <div className="mt-8">
            <Button
              href={action.href}
              {...(action.external ? { target: "_blank", rel: "noopener noreferrer", "aria-label": `${action.label}: ${place.title} (откроется в новой вкладке)` } : {})}
              className="w-full sm:w-auto"
            >
              {action.label}
              <ArrowRightIcon className="h-[18px] w-[18px]" />
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}
