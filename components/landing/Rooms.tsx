"use client";

import Link from "next/link";
import { motion } from "motion/react";
import { useCatalog } from "@/components/catalog/CatalogProvider";
import { RoomCollectionCard } from "@/components/landing/RoomCollectionCard";
import { HOME_ROOMS_LIMIT, recommendedOrder } from "@/lib/roomOrder";
import { fadeUpVariants, sectionRiseVariants } from "@/components/landing/motionVariants";

function SectionIntro() {
  return (
    <motion.div variants={fadeUpVariants} custom={0}>
      <p className="uppercase tracking-wide text-sm text-accent mb-2">Номера и люксы</p>
      <h2 className="text-2xl md:text-3xl font-semibold mb-2">Номер для вашего ритма</h2>
      <p className="max-w-xl opacity-70 mb-4">
        Для короткой поездки, работы или неспешных выходных. Выберите пространство, в котором
        будет комфортно именно вам.
      </p>
    </motion.div>
  );
}

export function Rooms() {
  const { rooms } = useCatalog();
  /* На главной всегда максимум 3 карточки, независимо от того, сколько номеров у отеля —
     4-й и далее уходят по ссылке «Смотреть все номера». Порядок — тот же «Рекомендуемые»,
     что и в каталоге /rooms (sortPriority, lib/roomOrder.ts), а не порядок в конфиге. */
  const visibleRooms = recommendedOrder(rooms).slice(0, HOME_ROOMS_LIMIT);

  if (visibleRooms.length === 0) return null;

  // Индексы за пределами длины никогда не читаются — доступ всегда за проверкой
  // visibleRooms.length в соответствующей ветке ниже.
  const featured = visibleRooms[0];
  const second = visibleRooms[1]!;
  const third = visibleRooms[2]!;

  return (
    <motion.section
      id="rooms"
      className="relative z-10 -mt-4 rounded-t-[28px] md:rounded-t-[40px] bg-background pt-16 md:pt-24 pb-6 px-6 md:px-12"
      variants={sectionRiseVariants}
      initial="hidden"
      whileInView="show"
      viewport={{ once: true, amount: 0.15 }}
    >
      <div className="max-w-[var(--container-width)] mx-auto">
        {visibleRooms.length === 1 && (
          <div>
            <SectionIntro />
            <motion.div variants={fadeUpVariants} custom={0.15}>
              <RoomCollectionCard room={featured} variant="featured" />
            </motion.div>
          </div>
        )}

        {visibleRooms.length === 2 && (
          <div>
            <SectionIntro />
            <div className="mt-2 grid grid-cols-1 lg:grid-cols-2 gap-8">
              <motion.div variants={fadeUpVariants} custom={0.15}>
                <RoomCollectionCard room={featured} variant="featured" />
              </motion.div>
              <motion.div variants={fadeUpVariants} custom={0.3}>
                <RoomCollectionCard room={second} variant="featured" />
              </motion.div>
            </div>
          </div>
        )}

        {visibleRooms.length >= 3 && (
          <div className="grid grid-cols-1 lg:grid-cols-5 gap-x-10 gap-y-6">
            <div className="lg:col-span-3">
              <SectionIntro />
              <motion.div variants={fadeUpVariants} custom={0.15}>
                <RoomCollectionCard room={featured} variant="featured" />
              </motion.div>
            </div>

            <motion.div
              className="lg:col-span-2 flex flex-col gap-3"
              variants={fadeUpVariants}
              custom={0.4}
            >
              <RoomCollectionCard room={second} variant="compact" />
              <RoomCollectionCard room={third} variant="compact" />
            </motion.div>
          </div>
        )}

        <div className="flex items-center gap-6 mt-3">
          <span className="h-px flex-1 bg-foreground/15" aria-hidden />
          <Link
            href="/rooms"
            className="shrink-0 inline-flex items-center gap-2 text-base font-medium text-foreground hover:text-accent transition"
          >
            Смотреть все номера
            <span className="text-accent text-lg leading-none" aria-hidden>→</span>
          </Link>
          <span className="h-px flex-1 bg-foreground/15" aria-hidden />
        </div>
      </div>
    </motion.section>
  );
}
