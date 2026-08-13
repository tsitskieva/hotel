"use client";

import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useBooking } from "@/components/booking/BookingProvider";
import { formatDateRange, guestsLabel, nightsWord } from "@/components/booking/formatting";

/**
 * Компактная закреплённая строка: появляется, когда полноразмерная форма поиска ушла из вида,
 * и только если даты уже выбраны — без них строке нечего показывать, кроме пустых полей.
 *
 * fixed, а не sticky: полоса не является частью потока списка номеров и должна вставать ровно
 * под шапкой независимо от того, где сейчас находится сама форма. z-40 держит её под шапкой (z-50).
 */
export function RoomsStickyBar({ visible, onEdit }: { visible: boolean; onEdit: () => void }) {
  const { checkIn, checkOut, adults, children, nights } = useBooking();
  const prefersReducedMotion = useReducedMotion();

  const show = visible && Boolean(checkIn && checkOut);

  return (
    <AnimatePresence>
      {show && checkIn && checkOut && (
        <motion.div
          className="fixed inset-x-0 top-[var(--header-height)] z-40 bg-card/95 backdrop-blur border-b border-black/8 shadow-sm"
          initial={prefersReducedMotion ? { opacity: 0 } : { y: -48, opacity: 0 }}
          animate={prefersReducedMotion ? { opacity: 1 } : { y: 0, opacity: 1 }}
          exit={prefersReducedMotion ? { opacity: 0 } : { y: -48, opacity: 0 }}
          transition={prefersReducedMotion ? { duration: 0 } : { duration: 0.25, ease: [0.22, 1, 0.36, 1] }}
        >
          <div className="px-6 md:px-12">
            <div className="max-w-[var(--container-width)] mx-auto h-14 flex items-center justify-between gap-4">
              <p className="min-w-0 truncate text-sm">
                <span className="font-medium">{formatDateRange(checkIn, checkOut)}</span>
                <span className="opacity-65">
                  {" · "}
                  {nights} {nightsWord(nights)}
                  {" · "}
                  {guestsLabel(adults, children)}
                </span>
              </p>

              <button
                type="button"
                onClick={onEdit}
                className="shrink-0 rounded-xl border border-accent/40 text-accent px-4 py-2 text-sm font-medium
                  hover:bg-accent-soft/60 transition"
              >
                Изменить
              </button>
            </div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
