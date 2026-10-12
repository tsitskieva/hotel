"use client";

import Image from "next/image";
import Link from "next/link";
import { motion, useReducedMotion } from "motion/react";
import { siteConfig } from "@/config/site.config";
import { Button } from "@/components/ui/Button";
import { useBooking } from "@/components/booking/BookingProvider";
import { imageMaskVariants } from "@/components/landing/motionVariants";
import { isSvg, roomPhotoAlt } from "@/lib/roomPhotos";
import type { ResolvedRoom } from "@/types";

export function RoomCollectionCard({
  room,
  variant,
}: {
  room: ResolvedRoom;
  variant: "featured" | "compact";
}) {
  const { goToBooking } = useBooking();
  const prefersReducedMotion = useReducedMotion();

  /* Временная кнопка до унификации карточек главной: приводит к общей форме дат. Категория не
     запоминается и в /booking не передаётся. */
  function handleCheckDates() {
    goToBooking();
  }

  const isFeatured = variant === "featured";

  return (
    <div className="flex flex-col">
      <motion.div
        variants={imageMaskVariants}
        custom={prefersReducedMotion}
        className={`overflow-hidden rounded-2xl aspect-[3/2] ${
          isFeatured ? "lg:aspect-[2/1]" : "lg:aspect-[3/1]"
        }`}
      >
        <Link href={`/rooms/${room.slug}`} className="relative block w-full h-full">
          <Image
            src={room.photo}
            alt={roomPhotoAlt(room.photos[0], room.name)}
            fill
            unoptimized={isSvg(room.photo)}
            sizes={isFeatured ? "(min-width: 1024px) 66vw, 100vw" : "(min-width: 1024px) 33vw, 100vw"}
            className="object-cover"
          />
        </Link>
      </motion.div>

      <div className={isFeatured ? "mt-2" : "mt-4"}>
        <h3 className={isFeatured ? "text-2xl md:text-3xl font-semibold" : "text-xl font-semibold"}>
          <Link href={`/rooms/${room.slug}`} className="hover:text-accent transition">
            {room.name}
          </Link>
        </h3>
        {/* Характеристики первого уровня — те же, что на карточке; не выбраны — строки нет */}
        {room.cardSpecs.length > 0 && (
          <p className="mt-1 text-sm opacity-70">{room.cardSpecs.map((spec) => spec.value).join(" · ")}</p>
        )}
        {room.description && <p className="mt-1 opacity-70 leading-snug">{room.description}</p>}

        <div className={`flex flex-wrap items-center justify-between gap-x-4 gap-y-2 ${isFeatured ? "mt-2" : "mt-4"}`}>
          <p className={isFeatured ? "text-xl font-semibold" : "text-lg font-semibold"}>
            от {room.pricePerNight.toLocaleString("ru-RU")} ₽
            <span className="text-sm font-normal opacity-60"> /ночь</span>
          </p>

          <div className="flex items-center gap-4">
            <Link
              href={`/rooms/${room.slug}`}
              className="text-sm opacity-70 hover:opacity-100 hover:text-accent transition"
            >
              О номере →
            </Link>
            <Button size="sm" onClick={handleCheckDates}>
              {siteConfig.booking.cta.checkDates}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
