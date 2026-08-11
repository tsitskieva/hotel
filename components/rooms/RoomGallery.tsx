"use client";

import Image from "next/image";
import { useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { RoomLightbox } from "@/components/rooms/RoomLightbox";
import { fadeUpVariants } from "@/components/landing/motionVariants";
import type { Room } from "@/types";

export function RoomGallery({ room }: { room: Room }) {
  const images = [room.photo, ...room.gallery];
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);

  return (
    <>
      <motion.div
        variants={fadeUpVariants}
        custom={0.15}
        initial="hidden"
        animate="show"
        className="grid grid-cols-1 lg:grid-cols-[1.55fr_1fr] gap-3 mb-10 md:mb-14"
      >
        <button
          type="button"
          onClick={() => setLightboxIndex(0)}
          className="group relative rounded-2xl overflow-hidden aspect-[4/3] lg:aspect-auto lg:h-full cursor-zoom-in"
        >
          <Image src={images[0]} alt={room.name} fill unoptimized priority className="object-cover" />
          <span className="absolute inset-0 bg-black/0 group-hover:bg-black/10 transition-colors" aria-hidden />
          <span
            className="absolute bottom-4 right-4 flex items-center gap-1.5 rounded-full bg-black/60 text-white
              text-sm px-4 py-2 backdrop-blur-sm"
          >
            ▧ Все фото · {images.length}
          </span>
        </button>

        <div className="hidden lg:grid grid-cols-2 grid-rows-2 gap-3">
          {images.slice(1, 5).map((src, i) => (
            <button
              key={src}
              type="button"
              onClick={() => setLightboxIndex(i + 1)}
              className="group relative rounded-2xl overflow-hidden aspect-square cursor-zoom-in"
            >
              <Image src={src} alt={`${room.name} — вид ${i + 2}`} fill unoptimized className="object-cover" />
              <span className="absolute inset-0 bg-black/0 group-hover:bg-black/10 transition-colors" aria-hidden />
            </button>
          ))}
        </div>
      </motion.div>

      <AnimatePresence>
        {lightboxIndex !== null && (
          <RoomLightbox
            images={images}
            alt={room.name}
            initialIndex={lightboxIndex}
            onClose={() => setLightboxIndex(null)}
          />
        )}
      </AnimatePresence>
    </>
  );
}
