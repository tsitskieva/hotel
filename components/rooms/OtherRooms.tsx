"use client";

import { motion } from "motion/react";
import { StayCarryLink } from "@/components/booking/StayCarryLink";
import { RoomCollectionCard } from "@/components/landing/RoomCollectionCard";
import { fadeUpVariants, sectionRiseVariants } from "@/components/landing/motionVariants";
import type { ResolvedRoom } from "@/types";

/**
 * Альтернативы в конце страницы номера: не больше двух (`otherRoomsFor`, lib/otherRooms.ts — порядок
 * «Рекомендуемые», без текущей). Карточка — компактный вариант карточки главной без бронирования и
 * подборки; даты и гости этой страницы переходят на соседний номер (`carryStay`). Нет альтернатив —
 * блока нет совсем. Одна — обычной ширины в первой колонке, на всю ширину её не растягиваем.
 */
export function OtherRooms({ rooms }: { rooms: ResolvedRoom[] }) {
  if (rooms.length === 0) return null;

  return (
    <motion.section
      variants={sectionRiseVariants}
      initial="hidden"
      whileInView="show"
      viewport={{ once: true, amount: 0.15 }}
      className="mb-16 md:mb-24"
    >
      <div className="flex flex-wrap items-end justify-between gap-4 mb-6 md:mb-8">
        <div>
          <p className="uppercase tracking-wide text-sm text-accent mb-2">Другие номера</p>
          <h2 className="text-2xl md:text-3xl font-semibold">Возможно, вам подойдёт</h2>
        </div>
        <StayCarryLink
          href="/rooms"
          className="inline-flex items-center gap-2 text-base font-medium hover:text-accent transition shrink-0"
        >
          Смотреть все номера
          <span className="text-accent text-lg leading-none" aria-hidden>
            →
          </span>
        </StayCarryLink>
      </div>

      <div className="grid grid-cols-1 gap-8 lg:grid-cols-2">
        {rooms.map((room, i) => (
          <motion.div key={room.id} variants={fadeUpVariants} custom={i * 0.1} className="flex">
            <RoomCollectionCard room={room} variant="alternative" carryStay />
          </motion.div>
        ))}
      </div>
    </motion.section>
  );
}
