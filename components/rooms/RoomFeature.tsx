"use client";

import Image from "next/image";
import { motion } from "motion/react";
import { sectionRiseVariants } from "@/components/landing/motionVariants";
import type { Room } from "@/types";

export function RoomFeature({ room }: { room: Room }) {
  return (
    <motion.section
      variants={sectionRiseVariants}
      initial="hidden"
      whileInView="show"
      viewport={{ once: true, amount: 0.2 }}
      className="mb-16 md:mb-24"
    >
      <div className="rounded-3xl overflow-hidden bg-accent-soft flex flex-col lg:flex-row-reverse">
        <div className="relative w-full lg:w-[65%] aspect-[4/3] lg:aspect-auto">
          <Image
            src={room.feature.image}
            alt={room.feature.heading}
            fill
            unoptimized
            className="object-cover"
          />
        </div>
        <div className="flex-1 flex flex-col justify-center px-6 py-8 md:px-10 md:py-10 lg:px-12">
          <p className="uppercase tracking-wide text-sm text-accent mb-2">{room.feature.eyebrow}</p>
          <h2 className="text-2xl md:text-3xl font-semibold mb-3">{room.feature.heading}</h2>
          <p className="opacity-75 leading-relaxed max-w-md">{room.feature.text}</p>
        </div>
      </div>
    </motion.section>
  );
}
