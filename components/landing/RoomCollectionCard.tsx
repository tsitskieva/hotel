"use client";

import Image from "next/image";
import Link from "next/link";
import { motion, useReducedMotion } from "motion/react";
import { useBooking } from "@/components/booking/BookingProvider";
import { imageMaskVariants } from "@/components/landing/motionVariants";
import type { Room } from "@/types";

export function RoomCollectionCard({
  room,
  variant,
}: {
  room: Room;
  variant: "featured" | "compact";
}) {
  const { setSelectedRoomId, checkIn, checkOut, setStep, requestDateFocus, goToBooking } =
    useBooking();
  const prefersReducedMotion = useReducedMotion();

  /* Номер запоминаем всегда. Если даты уже выбраны — раскрываем виджет с этим
     номером; если нет — оставляем свёрнутым и ставим курсор в «Заезд»
     (запрос фокуса сам прокручивает полосу к гостю). */
  function handleCheckDates() {
    setSelectedRoomId(room.id);

    if (checkIn && checkOut && checkIn < checkOut) {
      setStep("rooms");
      goToBooking();
      return;
    }

    requestDateFocus("section");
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
        <Link href={`/rooms/${room.id}`} className="relative block w-full h-full">
          <Image src={room.photo} alt={room.name} fill unoptimized className="object-cover" />
        </Link>
      </motion.div>

      <div className={isFeatured ? "mt-2" : "mt-4"}>
        <h3 className={isFeatured ? "text-2xl md:text-3xl font-semibold" : "text-xl font-semibold"}>
          <Link href={`/rooms/${room.id}`} className="hover:text-accent transition">
            {room.name}
          </Link>
        </h3>
        <p className="mt-1 text-sm opacity-70">
          {room.area} м² · до {room.capacity} гостей · {room.layoutDetail}
        </p>
        <p className="mt-1 opacity-70 leading-snug">{room.description}</p>

        <div className={`flex flex-wrap items-center justify-between gap-x-4 gap-y-2 ${isFeatured ? "mt-2" : "mt-4"}`}>
          <p className={isFeatured ? "text-xl font-semibold" : "text-lg font-semibold"}>
            от {room.pricePerNight.toLocaleString("ru-RU")} ₽
            <span className="text-sm font-normal opacity-60"> /ночь</span>
          </p>

          <div className="flex items-center gap-4">
            <Link
              href={`/rooms/${room.id}`}
              className="text-sm opacity-70 hover:opacity-100 hover:text-accent transition"
            >
              О номере →
            </Link>
            <button
              onClick={handleCheckDates}
              className="rounded-xl bg-accent text-white px-5 py-2.5 text-sm font-medium hover:brightness-110 transition"
            >
              Проверить даты
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
