"use client";

import Link from "next/link";
import { motion } from "motion/react";
import { siteConfig } from "@/config/site.config";
import { RoomCollectionCard } from "@/components/landing/RoomCollectionCard";
import { fadeUpVariants, sectionRiseVariants } from "@/components/landing/motionVariants";

export function Rooms() {
  const [panoramic, standard, suite] = ["panoramic", "standard", "suite"].map(
    (id) => siteConfig.rooms.find((r) => r.id === id)!
  );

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
        <div className="grid grid-cols-1 lg:grid-cols-5 gap-x-10 gap-y-6">
          <div className="lg:col-span-3">
            <motion.div variants={fadeUpVariants} custom={0}>
              <p className="uppercase tracking-wide text-sm text-accent mb-2">Номера и люксы</p>
              <h2 className="text-2xl md:text-3xl font-semibold mb-2">Номер для вашего ритма</h2>
              <p className="max-w-xl opacity-70 mb-4">
                Для короткой поездки, работы или неспешных выходных. Выберите пространство, в
                котором будет комфортно именно вам.
              </p>
            </motion.div>
            <motion.div variants={fadeUpVariants} custom={0.15}>
              <RoomCollectionCard room={panoramic} variant="featured" />
            </motion.div>
          </div>

          <motion.div
            className="lg:col-span-2 flex flex-col gap-3"
            variants={fadeUpVariants}
            custom={0.4}
          >
            <RoomCollectionCard room={standard} variant="compact" />
            <RoomCollectionCard room={suite} variant="compact" />
          </motion.div>
        </div>

        <div className="flex items-center gap-6 mt-3">
          <span className="h-px flex-1 bg-foreground/15" aria-hidden />
          <Link
            href="/#rooms"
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
