"use client";

import Image from "next/image";
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { motion, useReducedMotion } from "motion/react";
import type { ImageAsset } from "@/types";

interface Props {
  /** Кадры с собственными alt: подписи приходят из данных, а не собираются из номера кадра */
  photos: ImageAsset[];
  /** Чему принадлежит галерея — заголовок окна для скринридера */
  label: string;
  initialIndex: number;
  onClose: () => void;
}

/* Элементы, между которыми ходит Tab внутри окна. Фокус наружу не выпускаем: под окном
   лежит вся страница, и уход фокуса туда оставляет пользователя клавиатуры в пустоте. */
const FOCUSABLE = 'button, [href], [tabindex]:not([tabindex="-1"])';

/* Кнопки листания стоят по вертикальному центру области фото. Область фото — контейнер за вычетом нижнего
   отступа pb-4 (ниже идёт лента миниатюр), поэтому нижняя граница кнопки bottom-4 повторяет его, а `my-auto`
   при заданных top/bottom и высоте центрирует кнопку внутри них: top-1/2 считал бы середину вместе с отступом
   и опускал обе кнопки на 8px ниже центра фото. Стрелка — SVG, а не символ ← →: у символа центр линии
   определяет метрика шрифта (на базовой линии) и значок сидел ниже центра круга. */
const ARROW_BUTTON =
  "hidden md:flex absolute top-0 bottom-4 my-auto z-10 h-11 w-11 items-center justify-center rounded-full bg-white/10 text-white hover:bg-white/20 transition";

/* Стрелка влево; вправо — тот же значок, повёрнутый на 180° вокруг центра. Рисунок симметричен относительно
   центра viewBox, поэтому оба значка занимают один и тот же прямоугольник в центре кнопки. */
function ArrowIcon({ className = "" }: { className?: string }) {
  return (
    <svg
      aria-hidden
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={`h-5 w-5 shrink-0 ${className}`}
    >
      <path d="M4 12h16M8.5 7.5 4 12l4.5 4.5" />
    </svg>
  );
}

/* Навигация зациклена (последнее фото → первое и обратно) вместо отключения стрелок на границах —
   при всего 5 фото это меньше тупиков в UX, чем дизейбл-состояние кнопки. */
export function RoomLightbox({ photos, label, initialIndex, onClose }: Props) {
  const [index, setIndex] = useState(initialIndex);
  const prefersReducedMotion = useReducedMotion();
  const touchStartX = useRef<number | null>(null);
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const figureRef = useRef<HTMLDivElement | null>(null);
  const closeButtonRef = useRef<HTMLButtonElement | null>(null);
  const stripRef = useRef<HTMLDivElement | null>(null);
  // Компонент рендерится только на клиенте (условно, по клику), document уже доступен на первом рендере.
  const [portalTarget] = useState<HTMLElement>(() => document.body);

  /* Один кадр: листать нечего — без стрелок, счётчика «01 / 01», ленты миниатюр и свайпа. Кадров больше — всё как прежде. */
  const single = photos.length <= 1;

  const goNext = useCallback(() => setIndex((i) => (i + 1) % photos.length), [photos.length]);
  const goPrev = useCallback(() => setIndex((i) => (i - 1 + photos.length) % photos.length), [photos.length]);

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        onClose();
        return;
      }
      if (e.key === "ArrowRight") {
        goNext();
        return;
      }
      if (e.key === "ArrowLeft") {
        goPrev();
        return;
      }
      if (e.key !== "Tab") return;

      const nodes = dialogRef.current?.querySelectorAll<HTMLElement>(FOCUSABLE);
      if (!nodes || nodes.length === 0) return;
      const first = nodes[0]!;
      const last = nodes[nodes.length - 1]!;
      const active = document.activeElement;
      const inside = active instanceof Node && dialogRef.current!.contains(active);

      if (e.shiftKey && (!inside || active === first)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && (!inside || active === last)) {
        e.preventDefault();
        first.focus();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose, goNext, goPrev]);

  /* Фокус входит в окно сразу, иначе первый Tab уводит на страницу под ним. Возврат фокуса
     на плитку, с которой открыли, делает вызывающая сторона: она знает, какая это была. */
  useEffect(() => {
    closeButtonRef.current?.focus();
  }, []);

  /* Лента миниатюр прокручивается по горизонтали: при десятке и более кадров на узком экране она шире
     окна. Активная миниатюра держится по центру ленты; крутим саму ленту, а не страницу (scrollIntoView
     дёргал бы и окно). Лента короче окна — прокручивать нечего, ничего не происходит. */
  useEffect(() => {
    const strip = stripRef.current;
    const active = strip?.querySelector<HTMLElement>('[aria-current="true"]');
    if (!strip || !active || strip.scrollWidth <= strip.clientWidth) return;
    strip.scrollTo({
      left: active.offsetLeft - (strip.clientWidth - active.offsetWidth) / 2,
      behavior: prefersReducedMotion ? "auto" : "smooth",
    });
  }, [index, prefersReducedMotion]);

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

  /* Закрытие кликом мимо фотографии. Проверяем не совпадение target с подложкой, а попадание
     в само фото или в кнопку: между ними лежат контейнеры разметки, и клик по отступу вокруг
     фото приходит именно в них. */
  function onBackdropClick(e: React.MouseEvent) {
    const target = e.target as HTMLElement;
    if (target.closest("button")) return;
    if (figureRef.current?.contains(target)) return;
    onClose();
  }

  function onTouchStart(e: React.TouchEvent) {
    touchStartX.current = e.touches[0].clientX;
  }
  function onTouchEnd(e: React.TouchEvent) {
    if (touchStartX.current === null || single) return;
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
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-label={label}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={transition}
      className="fixed inset-0 z-[100] bg-[#1c130c]/95 flex flex-col"
      onClick={onBackdropClick}
      onTouchStart={onTouchStart}
      onTouchEnd={onTouchEnd}
    >
      <div className="flex items-center justify-between px-5 py-4 md:px-8 text-white/80">
        {single ? (
          <span aria-hidden />
        ) : (
          <span className="text-sm tabular-nums">
            {String(index + 1).padStart(2, "0")} / {String(photos.length).padStart(2, "0")}
          </span>
        )}
        <button
          ref={closeButtonRef}
          type="button"
          onClick={onClose}
          aria-label="Закрыть просмотр фото"
          className="text-2xl leading-none w-9 h-9 flex items-center justify-center hover:text-white transition"
        >
          ×
        </button>
      </div>

      <div className="relative flex-1 flex items-center justify-center px-4 pb-4 md:px-16 min-h-0">
        {!single && (
          <button
            type="button"
            onClick={goPrev}
            aria-label="Предыдущее фото"
            className={`${ARROW_BUTTON} left-4`}
          >
            <ArrowIcon />
          </button>
        )}

        <motion.div
          key={index}
          ref={figureRef}
          initial={{ opacity: 0, scale: 0.98 }}
          animate={{ opacity: 1, scale: 1 }}
          transition={transition}
          className="relative w-full h-full max-w-4xl"
        >
          <Image
            src={photos[index]!.src}
            alt={photos[index]!.alt}
            fill
            sizes="(min-width: 1024px) 56rem, 100vw"
            /* Растровые файлы идут через оптимизатор Next: в оригинале фото клиента весят
               мегабайты. SVG-плейсхолдеры проекта оптимизатор не принимает. */
            unoptimized={photos[index]!.src.endsWith(".svg")}
            className="object-contain"
          />
        </motion.div>

        {!single && (
          <button
            type="button"
            onClick={goNext}
            aria-label="Следующее фото"
            className={`${ARROW_BUTTON} right-4`}
          >
            <ArrowIcon className="rotate-180" />
          </button>
        )}
      </div>

      {!single && (
        <>
          {/* Внешний блок прокручивается, внутренний центрируется margin:auto: влезает — по центру, не влезает —
              с начала ленты (justify-center обрезал бы левые миниатюры без возможности до них добраться). */}
          <div ref={stripRef} className="relative overflow-x-auto px-4 pt-1 pb-5 md:pb-8 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            <div className="mx-auto flex w-max items-center gap-2">
              {photos.map((photo, i) => (
                <button
                  key={`${photo.src}-${i}`}
                  type="button"
                  onClick={() => setIndex(i)}
                  aria-label={`Перейти к фото ${i + 1}: ${photo.alt}`}
                  aria-current={i === index}
                  className={`relative w-12 h-12 md:w-14 md:h-14 rounded-lg overflow-hidden shrink-0 transition
                    ${i === index ? "ring-2 ring-white" : "opacity-50 hover:opacity-80"}`}
                >
                  <Image
                    src={photo.src}
                    alt=""
                    fill
                    sizes="56px"
                    unoptimized={photo.src.endsWith(".svg")}
                    className="object-cover"
                  />
                </button>
              ))}
            </div>
          </div>
        </>
      )}
    </motion.div>,
    portalTarget
  );
}
