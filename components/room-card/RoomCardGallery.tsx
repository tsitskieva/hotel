"use client";

import Image from "next/image";
import { useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { RoomCardLink } from "@/components/room-card/RoomCardLink";
import { isSvg, roomPhotoAlt } from "@/lib/roomPhotos";
import type { RoomPhoto } from "@/types";

interface Props {
  /** Первое — главное. Одно фото (или заглушка) — без листания и индикатора. alt — подпись владельца */
  images: RoomPhoto[];
  roomName: string;
  /** Страница категории: клик по фото ведёт туда, как и название; нет — фото не ссылка */
  href: string | undefined;
  carryStay: boolean;
  /** Мест нет — фото приглушается, карточка остаётся полноценной */
  dimmed: boolean;
  /** Первая карточка списка — LCP страницы */
  priority: boolean;
  /** Атрибут sizes оптимизатора; по умолчанию — половина экрана с lg (карточка каталога) */
  sizes?: string;
}

/** Больше точек индикатор не показывает: окно едет за активной, крайние уменьшаются */
const MAX_DOTS = 5;

/**
 * Фото карточки номера. Одна дорожка со scroll-snap — единственный источник активного фото:
 * - тач: нативный свайп дорожки (влево — следующее), вертикальная прокрутка страницы не мешает;
 * - мышь: площадь фото делится на N сегментов по горизонтали, фото меняется только при переходе
 *   курсора через границу сегмента; после ухода курсора остаётся последнее;
 * - клавиатура: дорожка — фокусируемая область, ←/→ листают.
 * Клик по фото — переход на страницу категории (свайп клик не вызывает). Ссылки фото вне порядка
 * табуляции: доступная ссылка карточки одна — в названии.
 */
export function RoomCardGallery({ images, roomName, href, carryStay, dimmed, priority, sizes = "(min-width: 1024px) 50vw, 100vw" }: Props) {
  const track = useRef<HTMLDivElement>(null);
  const [index, setIndex] = useState(0);
  // Фото после первого грузятся лениво; как только гость тянется к галерее — все сразу, чтобы при
  // листании не мелькал пустой кадр
  const [warm, setWarm] = useState(false);
  const total = images.length;
  const imageClass = `object-cover ${dimmed ? "opacity-60" : ""}`;

  if (total <= 1) {
    return (
      <RoomCardLink href={href} carryStay={carryStay} tabIndex={-1} className="relative block h-full w-full">
        <Image
          src={images[0]!.src}
          alt={roomPhotoAlt(images[0], roomName)}
          fill
          unoptimized={isSvg(images[0]!.src)}
          priority={priority}
          sizes={sizes}
          className={imageClass}
        />
      </RoomCardLink>
    );
  }

  function show(next: number, behavior: ScrollBehavior) {
    const element = track.current;
    if (!element) return;
    const target = Math.max(0, Math.min(total - 1, next));
    element.scrollTo({ left: target * element.clientWidth, behavior });
  }

  function onScroll() {
    const element = track.current;
    if (!element || element.clientWidth === 0) return;
    setIndex(Math.max(0, Math.min(total - 1, Math.round(element.scrollLeft / element.clientWidth))));
  }

  function onPointerMove(event: PointerEvent<HTMLDivElement>) {
    if (event.pointerType !== "mouse") return;
    const rect = event.currentTarget.getBoundingClientRect();
    const segment = Math.min(total - 1, Math.max(0, Math.floor(((event.clientX - rect.left) / rect.width) * total)));
    if (segment !== index) show(segment, "instant");
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
    event.preventDefault();
    setWarm(true);
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    show(index + (event.key === "ArrowRight" ? 1 : -1), reduced ? "instant" : "smooth");
  }

  return (
    <div className="relative h-full w-full">
      <div
        ref={track}
        tabIndex={0}
        role="group"
        aria-roledescription="галерея"
        aria-label={`Фото номера «${roomName}», ${total}. Листайте стрелками влево и вправо`}
        onScroll={onScroll}
        onPointerEnter={() => setWarm(true)}
        onTouchStart={() => setWarm(true)}
        onFocus={() => setWarm(true)}
        onPointerMove={onPointerMove}
        onKeyDown={onKeyDown}
        className="flex h-full w-full snap-x snap-mandatory overflow-x-auto overscroll-x-contain [scrollbar-width:none]
          focus-visible:outline-2 focus-visible:outline-offset-[-3px] focus-visible:outline-accent [&::-webkit-scrollbar]:hidden"
      >
        {images.map((photo, i) => (
          <RoomCardLink
            key={`${photo.src}-${i}`}
            href={href}
            carryStay={carryStay}
            tabIndex={-1}
            draggable={false}
            className="relative block h-full w-full shrink-0 snap-start snap-always"
          >
            <Image
              src={photo.src}
              alt={roomPhotoAlt(photo, `${roomName} — фото ${i + 1} из ${total}`)}
              fill
              unoptimized={isSvg(photo.src)}
              priority={priority && i === 0}
              loading={priority && i === 0 ? undefined : warm || i === 0 ? "eager" : "lazy"}
              draggable={false}
              sizes={sizes}
              className={imageClass}
            />
          </RoomCardLink>
        ))}
      </div>
      <GalleryDots count={total} active={index} />
    </div>
  );
}

/** Позиция фото: точки, не цифры. При многих фото — окно из MAX_DOTS, крайние меньше («есть ещё») */
function GalleryDots({ count, active }: { count: number; active: number }) {
  const start = count <= MAX_DOTS ? 0 : Math.min(Math.max(active - Math.floor(MAX_DOTS / 2), 0), count - MAX_DOTS);
  const end = Math.min(count, start + MAX_DOTS);
  const dots = [];
  for (let i = start; i < end; i += 1) {
    const edge = (i === start && start > 0) || (i === end - 1 && end < count);
    const size = i === active ? "h-2 w-2 bg-white" : edge ? "h-1 w-1 bg-white/70" : "h-1.5 w-1.5 bg-white/70";
    dots.push(<span key={i} className={`rounded-full transition-all duration-200 ${size}`} />);
  }
  return (
    <div
      aria-hidden
      className="pointer-events-none absolute bottom-3 left-1/2 flex h-4 -translate-x-1/2 items-center gap-1.5 rounded-full bg-black/35 px-2 backdrop-blur-sm"
    >
      {dots}
    </div>
  );
}
