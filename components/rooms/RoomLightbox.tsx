"use client";

import Image from "next/image";
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { motion, useReducedMotion } from "motion/react";

interface Props {
  images: string[];
  alt: string;
  initialIndex: number;
  onClose: () => void;
}

/* Навигация зациклена (последнее фото → первое и обратно) вместо отключения стрелок на границах —
   при всего 5 фото это меньше тупиков в UX, чем дизейбл-состояние кнопки. */
export function RoomLightbox({ images, alt, initialIndex, onClose }: Props) {
  const [index, setIndex] = useState(initialIndex);
  const prefersReducedMotion = useReducedMotion();
  const touchStartX = useRef<number | null>(null);
  // Компонент рендерится только на клиенте (условно, по клику), document уже доступен на первом рендере.
  const [portalTarget] = useState<HTMLElement>(() => document.body);

  const goNext = useCallback(() => setIndex((i) => (i + 1) % images.length), [images.length]);
  const goPrev = useCallback(() => setIndex((i) => (i - 1 + images.length) % images.length), [images.length]);

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
      else if (e.key === "ArrowRight") goNext();
      else if (e.key === "ArrowLeft") goPrev();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose, goNext, goPrev]);

  /* Блокировка скролла body без визуального прыжка: фиксируем позицию через position:fixed
     с отрицательным top, а не overflow:hidden (последний сбрасывает scrollY на 0 при снятии). */
  useEffect(() => {
    const scrollY = window.scrollY;
    const { style } = document.body;
    style.position = "fixed";
    style.top = `-${scrollY}px`;
    style.left = "0";
    style.right = "0";
    return () => {
      style.position = "";
      style.top = "";
      style.left = "";
      style.right = "";
      window.scrollTo(0, scrollY);
    };
  }, []);

  function onTouchStart(e: React.TouchEvent) {
    touchStartX.current = e.touches[0].clientX;
  }
  function onTouchEnd(e: React.TouchEvent) {
    if (touchStartX.current === null) return;
    const delta = e.changedTouches[0].clientX - touchStartX.current;
    touchStartX.current = null;
    if (Math.abs(delta) < 40) return;
    if (delta > 0) goPrev();
    else goNext();
  }

  const transition = prefersReducedMotion
    ? { duration: 0 }
    : { duration: 0.22, ease: [0.22, 1, 0.36, 1] as const };

  /* Портал в document.body: без него motion.div-предки (RoomGallery и выше) применяют transform
     для своих анимаций, а transform создаёт новый stacking context — z-[100] тогда сравнивается
     только внутри него и шапка (position:sticky, z-50) рисуется поверх лайтбокса, несмотря на
     больший z-index. */
  return createPortal(
    <motion.div
      role="dialog"
      aria-modal="true"
      aria-label={alt}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={transition}
      className="fixed inset-0 z-[100] bg-[#1c130c]/95 flex flex-col"
      onTouchStart={onTouchStart}
      onTouchEnd={onTouchEnd}
    >
      <div className="flex items-center justify-between px-5 py-4 md:px-8 text-white/80">
        <span className="text-sm tabular-nums">
          {String(index + 1).padStart(2, "0")} / {String(images.length).padStart(2, "0")}
        </span>
        <button
          type="button"
          onClick={onClose}
          aria-label="Закрыть просмотр фото"
          className="text-2xl leading-none w-9 h-9 flex items-center justify-center hover:text-white transition"
        >
          ×
        </button>
      </div>

      <div className="relative flex-1 flex items-center justify-center px-4 pb-4 md:px-16 min-h-0">
        <button
          type="button"
          onClick={goPrev}
          aria-label="Предыдущее фото"
          className="hidden md:flex absolute left-4 top-1/2 -translate-y-1/2 z-10 w-11 h-11 items-center
            justify-center rounded-full bg-white/10 text-white hover:bg-white/20 transition"
        >
          ←
        </button>

        <motion.div
          key={index}
          initial={{ opacity: 0, scale: 0.98 }}
          animate={{ opacity: 1, scale: 1 }}
          transition={transition}
          className="relative w-full h-full max-w-4xl"
        >
          <Image
            src={images[index]}
            alt={`${alt} — фото ${index + 1}`}
            fill
            unoptimized
            className="object-contain"
          />
        </motion.div>

        <button
          type="button"
          onClick={goNext}
          aria-label="Следующее фото"
          className="hidden md:flex absolute right-4 top-1/2 -translate-y-1/2 z-10 w-11 h-11 items-center
            justify-center rounded-full bg-white/10 text-white hover:bg-white/20 transition"
        >
          →
        </button>
      </div>

      <div className="flex items-center justify-center gap-2 pb-5 md:pb-8 px-4">
        {images.map((src, i) => (
          <button
            key={src}
            type="button"
            onClick={() => setIndex(i)}
            aria-label={`Перейти к фото ${i + 1}`}
            aria-current={i === index}
            className={`relative w-12 h-12 md:w-14 md:h-14 rounded-lg overflow-hidden shrink-0 transition
              ${i === index ? "ring-2 ring-white" : "opacity-50 hover:opacity-80"}`}
          >
            <Image src={src} alt="" fill unoptimized className="object-cover" />
          </button>
        ))}
      </div>
    </motion.div>,
    portalTarget
  );
}
