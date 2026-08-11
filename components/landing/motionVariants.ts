import type { Variants } from "motion/react";

const easeOut = [0.22, 1, 0.36, 1] as const;

export const sectionRiseVariants: Variants = {
  hidden: { y: 56 },
  show: { y: 0, transition: { duration: 0.7, ease: easeOut } },
};

export const fadeUpVariants: Variants = {
  hidden: { opacity: 0, y: 20 },
  show: (delay: number = 0) => ({
    opacity: 1,
    y: 0,
    transition: { duration: 0.6, ease: easeOut, delay },
  }),
};

export const imageMaskVariants: Variants = {
  hidden: { clipPath: "inset(94% 0% 0% 0%)" },
  show: (reducedMotion: boolean = false) => ({
    clipPath: "inset(0% 0% 0% 0%)",
    transition: reducedMotion ? { duration: 0 } : { duration: 0.9, ease: easeOut },
  }),
};

export const mapRevealVariants: Variants = {
  hidden: { opacity: 0, scale: 1.015, clipPath: "inset(0% 0% 8% 0%)" },
  show: (reducedMotion: boolean = false) => ({
    opacity: 1,
    scale: 1,
    clipPath: "inset(0% 0% 0% 0%)",
    transition: reducedMotion ? { duration: 0 } : { duration: 0.78, ease: easeOut },
  }),
};

export const fadeInRowVariants: Variants = {
  hidden: { opacity: 0, x: -8 },
  show: (delay: number = 0) => ({
    opacity: 1,
    x: 0,
    transition: { duration: 0.45, ease: easeOut, delay },
  }),
};
