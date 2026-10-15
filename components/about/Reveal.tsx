"use client";

import type { ReactNode } from "react";
import { motion } from "motion/react";
import { fadeUpVariants } from "@/components/landing/motionVariants";

/**
 * Появление блока при прокрутке. Серверные секции страницы /about остаются серверными и
 * оборачивают в Reveal только то, что должно появляться; reduced-motion отключает смещение
 * глобально (`MotionConfig reducedMotion="user"` в app/layout.tsx). Каждый Reveal ведёт свою
 * анимацию сам и ничего не наследует от родителя — при заходе по якорю браузер прыгает до
 * гидратации, и унаследованное состояние hidden оставалось бы навсегда.
 */
export function Reveal({
  children,
  delay = 0,
  className,
}: {
  children: ReactNode;
  delay?: number;
  className?: string;
}) {
  return (
    <motion.div
      className={className}
      variants={fadeUpVariants}
      custom={delay}
      initial="hidden"
      whileInView="show"
      viewport={{ once: true, amount: 0.2 }}
    >
      {children}
    </motion.div>
  );
}
