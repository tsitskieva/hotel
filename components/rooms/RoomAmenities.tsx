"use client";

import { motion } from "motion/react";
import { roomAmenityIcons } from "@/components/rooms/RoomIcons";
import { sectionRiseVariants } from "@/components/landing/motionVariants";
import type { ResolvedRoom } from "@/types";

/**
 * Удобства номера по группам из каталога (задача 20, этап 7; lib/rooms.ts). Пустые группы сюда не
 * приходят; не выбрано ни одного удобства — блока нет
 */
export function RoomAmenities({ room }: { room: ResolvedRoom }) {
  if (room.amenityCategories.length === 0) return null;

  return (
    <motion.section
      variants={sectionRiseVariants}
      initial="hidden"
      whileInView="show"
      viewport={{ once: true, amount: 0.15 }}
      className="mb-16 md:mb-24"
    >
      <p className="uppercase tracking-wide text-sm text-accent mb-2">Всё для комфорта</p>
      <h2 className="text-2xl md:text-3xl font-semibold mb-8 md:mb-10">
        В номере есть всё необходимое
      </h2>

      <div
        className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-y-8 sm:gap-y-10
          divide-y sm:divide-y-0 sm:divide-x divide-black/10"
      >
        {room.amenityCategories.map((category) => {
          const Icon = roomAmenityIcons[category.icon];
          return (
            <div key={category.title} className="pt-8 sm:pt-0 first:pt-0 sm:px-6">
              <div className="flex items-center gap-2 mb-3">
                <Icon className="w-[18px] h-[18px] text-accent" />
                <h3 className="uppercase tracking-wide text-sm font-semibold">{category.title}</h3>
              </div>
              <ul className="space-y-1.5 text-sm opacity-75">
                {category.items.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </div>
          );
        })}
      </div>
    </motion.section>
  );
}
