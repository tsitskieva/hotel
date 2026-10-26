"use client";

import Image from "next/image";
import { useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { RoomLightbox } from "@/components/rooms/RoomLightbox";
import { fadeUpVariants } from "@/components/landing/motionVariants";
import { roomPhotoAlt } from "@/lib/roomPhotos";
import type { ImageAsset, ResolvedRoom } from "@/types";

export function RoomGallery({ room }: { room: ResolvedRoom }) {
  /* Лайтбокс принимает кадры с собственными alt: на странице номера они выводятся из названия,
     в других разделах (например, «Об отеле») приходят из данных. Подпись, заданная владельцем у
     фото (C7), заменяет вычисленную. */
  const photos: ImageAsset[] = room.photos.map((photo, i) => ({
    src: photo.src,
    alt: roomPhotoAlt(photo, i === 0 ? room.name : `${room.name} — вид ${i + 1}`),
  }));
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
  // Плитка, с которой открыли: на неё возвращается фокус при закрытии.
  const triggerRef = useRef<HTMLButtonElement | null>(null);

  function openLightbox(index: number, trigger: HTMLButtonElement) {
    triggerRef.current = trigger;
    setLightboxIndex(index);
  }

  function closeLightbox() {
    setLightboxIndex(null);
    triggerRef.current?.focus();
  }

  /* Своих фото у категории нет (не добавлены в админке или все убраны): одна широкая
     плитка-заглушка без счётчика «Все фото» и без лайтбокса — листать нечего. Заглушка не фото
     номера, поэтому alt пустой. */
  if (!room.hasPhotos) {
    return (
      <motion.div
        variants={fadeUpVariants}
        custom={0.15}
        initial="hidden"
        animate="show"
        className="relative rounded-2xl overflow-hidden aspect-[4/3] md:aspect-[16/9] lg:aspect-[21/9] mb-10 md:mb-14"
      >
        <Image src={room.photo} alt="" fill unoptimized priority className="object-cover" />
      </motion.div>
    );
  }

  /* Единственное фото: правой сетки нет, поэтому высоту большой плитке не у кого занять (`lg:h-full` при пустой сетке давал полосу
     в высоту одного зазора). Колонка одна, плитка на всю ширину с устойчивой высотой по соотношению сторон — как у заглушки без
     фото; фото заполняет её object-cover без искажений. Ниже lg вид прежний (4:3). */
  const single = photos.length === 1;

  return (
    <>
      <motion.div
        variants={fadeUpVariants}
        custom={0.15}
        initial="hidden"
        animate="show"
        className={`grid grid-cols-1 ${single ? "" : "lg:grid-cols-[1.55fr_1fr]"} gap-3 mb-10 md:mb-14`}
      >
        <button
          type="button"
          onClick={(e) => openLightbox(0, e.currentTarget)}
          className={`group relative rounded-2xl overflow-hidden aspect-[4/3] cursor-zoom-in ${
            single ? "lg:aspect-[21/9]" : "lg:aspect-auto lg:h-full"
          }`}
        >
          <Image
            src={photos[0]!.src}
            alt={photos[0]!.alt}
            fill
            priority
            sizes={single ? "100vw" : "(min-width: 1024px) 60vw, 100vw"}
            className="object-cover"
          />
          <span className="absolute inset-0 bg-black/0 group-hover:bg-black/10 transition-colors" aria-hidden />
          <span
            className="absolute bottom-4 right-4 flex items-center gap-1.5 rounded-full bg-black/60 text-white
              text-sm px-4 py-2 backdrop-blur-sm"
          >
            ▧ Все фото · {photos.length}
          </span>
        </button>

        {!single && (
          <div className="hidden lg:grid grid-cols-2 grid-rows-2 gap-3">
            {photos.slice(1, 5).map((photo, i) => (
              <button
                key={photo.src}
                type="button"
                onClick={(e) => openLightbox(i + 1, e.currentTarget)}
                className="group relative rounded-2xl overflow-hidden aspect-square cursor-zoom-in"
              >
                <Image src={photo.src} alt={photo.alt} fill sizes="25vw" className="object-cover" />
                <span className="absolute inset-0 bg-black/0 group-hover:bg-black/10 transition-colors" aria-hidden />
              </button>
            ))}
          </div>
        )}
      </motion.div>

      <AnimatePresence>
        {lightboxIndex !== null && (
          <RoomLightbox
            photos={photos}
            label={`Фотографии номера «${room.name}»`}
            initialIndex={lightboxIndex}
            onClose={closeLightbox}
          />
        )}
      </AnimatePresence>
    </>
  );
}
