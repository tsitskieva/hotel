"use client";

import { motion } from "motion/react";
import { StayCarryLink } from "@/components/booking/StayCarryLink";
import { RoomCard } from "@/components/room-card/RoomCard";
import { formatPrice } from "@/components/booking/formatting";
import { fadeUpVariants, sectionRiseVariants } from "@/components/landing/motionVariants";
import type { ResolvedRoom } from "@/types";

export function OtherRooms({ rooms }: { rooms: ResolvedRoom[] }) {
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

      {/* Та же карточка, что в каталоге; без бронирования — смена номера со страницы номера идёт
          только переходом на его страницу. Даты и гости этой страницы переходят на соседний номер */}
      <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
        {rooms.map((room, i) => (
          <motion.div key={room.id} variants={fadeUpVariants} custom={i * 0.1} className="flex">
            <RoomCard room={room} href={`/rooms/${room.slug}`} carryStay className="w-full border-black/8">
              <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
                <p className="whitespace-nowrap text-lg font-semibold">
                  от {formatPrice(room.pricePerNight)}
                  <span className="text-sm font-normal text-foreground/60"> /ночь</span>
                </p>
                <StayCarryLink
                  href={`/rooms/${room.slug}`}
                  className="inline-flex min-h-11 items-center text-sm font-medium text-accent-deep transition hover:brightness-110"
                >
                  Смотреть номер →
                </StayCarryLink>
              </div>
            </RoomCard>
          </motion.div>
        ))}
      </div>
    </motion.section>
  );
}
