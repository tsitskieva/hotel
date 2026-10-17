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
     4-й и далее уходят по ссылке «Все номера». Порядок — тот же «Рекомендуемые»,
     что и в каталоге /rooms (sortPriority, lib/roomOrder.ts), а не порядок в конфиге. */
  const visibleRooms = recommendedOrder(rooms).slice(0, HOME_ROOMS_LIMIT);

  if (visibleRooms.length === 0) return null;

  // Индексы за пределами длины никогда не читаются — доступ всегда за проверкой
  // visibleRooms.length в соответствующей ветке ниже.
  const featured = visibleRooms[0];
  const second = visibleRooms[1]!;
  const third = visibleRooms[2]!;

  /* Ниже lg все раскладки — один столбик равноправных карточек: колонки сетки просто встают
     друг под друга, а карточка сама берёт общий для всех вид (RoomCollectionCard). */
  return (
    <section id="rooms" className="relative bg-background pt-16 md:pt-24 pb-6 px-6 md:px-12">
      {/* Фон секции неподвижен: граница с Hero ровная. Подъём при появлении — у содержимого */}
      <motion.div
        className="max-w-[var(--container-width)] mx-auto"
        variants={sectionRiseVariants}
        initial="hidden"
        whileInView="show"
        viewport={{ once: true, amount: 0.15 }}
      >
        {visibleRooms.length === 1 && (
          <div>
            <SectionIntro />
            <motion.div className="flex" variants={fadeUpVariants} custom={0.15}>
              <RoomCollectionCard room={featured} variant="single" />
            </motion.div>
          </div>
        )}

        {visibleRooms.length === 2 && (
          <div>
            <SectionIntro />
            {/* Две категории — равный вес, обе большие, 50/50 */}
            <div className="mt-2 grid grid-cols-1 lg:grid-cols-2 gap-8">
              <motion.div className="flex" variants={fadeUpVariants} custom={0.15}>
                <RoomCollectionCard room={featured} variant="pair" />
              </motion.div>
              <motion.div className="flex" variants={fadeUpVariants} custom={0.3}>
                <RoomCollectionCard room={second} variant="pair" />
              </motion.div>
            </div>
          </div>
        )}

        {visibleRooms.length >= 3 && (
          /* С lg колонки растягиваются до общей высоты, а разницу забирают фото (variant featured /
             compact): низ большой карточки и нижней малой совпадает при любой длине текста */
          <div className="grid grid-cols-1 lg:grid-cols-5 gap-x-10 gap-y-8">
            <div className="lg:col-span-3 flex flex-col">
              <SectionIntro />
              <motion.div className="flex flex-1" variants={fadeUpVariants} custom={0.15}>
                <RoomCollectionCard room={featured} variant="featured" />
              </motion.div>
            </div>

            <motion.div className="lg:col-span-2 flex flex-col gap-8 lg:gap-6" variants={fadeUpVariants} custom={0.4}>
              <div className="flex flex-1">
                <RoomCollectionCard room={second} variant="compact" />
              </div>
              <div className="flex flex-1">
                <RoomCollectionCard room={third} variant="compact" />
              </div>
            </motion.div>
          </div>
        )}

        {/* Завершение блока и переход к каталогу — действие всей секции, а не последней карточки:
            ссылка между линиями и без стрелки, чтобы не повторять «Подробнее о номере →».
            Кликабелен только текст; линии делят остаток ширины, но не исчезают и на 320 px */}
        <div className="mt-12 flex items-center gap-6">
          <span className="h-px min-w-8 flex-1 bg-foreground/15" aria-hidden />
          <Link
            href="/rooms"
            className="shrink-0 whitespace-nowrap rounded-sm text-base font-semibold text-foreground transition hover:text-accent
              focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-accent"
          >
            Все номера
          </Link>
          <span className="h-px min-w-8 flex-1 bg-foreground/15" aria-hidden />
        </div>
      </motion.div>
    </section>
  );
}
