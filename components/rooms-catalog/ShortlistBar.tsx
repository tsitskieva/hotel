"use client";

import { useEffect, useRef } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { siteConfig } from "@/config/site.config";
import { Button } from "@/components/ui/Button";
import { variantsWord } from "@/components/booking/formatting";

/** Высота панели для тех, кого она могла бы перекрыть: конец страницы (футер) и RequestReminder */
const HEIGHT_VAR = "--bottom-bar-height";

/**
 * Нижняя панель подборки каталога: счётчик и переход в /booking. Есть только при непустой
 * подборке. Компактная: без карточек внутри — что в подборке, видно по самим карточкам.
 *
 * fixed, а не sticky: панель не часть потока списка и держится у нижнего края на всём пути
 * до футера. z-30 — как у RequestReminder, ниже закреплённой строки поиска (z-40), меню
 * и шапки; напоминание поднимается над панелью на её высоту, конец страницы — тоже.
 */
export function ShortlistBar({
  count,
  href,
  announce,
}: {
  count: number;
  href: string;
  /** Гость менял подборку на этой странице: только тогда счётчик озвучивается — не при каждой загрузке */
  announce: boolean;
}) {
  const texts = siteConfig.roomsPage.shortlist;
  const prefersReducedMotion = useReducedMotion();
  const panelRef = useRef<HTMLDivElement>(null);
  const visible = count > 0;
  const label = visible ? texts.count({ variantsLabel: `${count} ${variantsWord(count)}` }) : "";
  const announcement = !announce ? "" : visible ? label : texts.empty;

  useEffect(() => {
    const panel = panelRef.current;
    const root = document.documentElement;
    if (!visible || !panel) return;
    const update = () => root.style.setProperty(HEIGHT_VAR, `${panel.offsetHeight}px`);
    update();
    const observer = new ResizeObserver(update);
    observer.observe(panel);
    return () => {
      observer.disconnect();
      root.style.removeProperty(HEIGHT_VAR);
    };
  }, [visible]);

  return (
    <>
      {/* Живая область существует всегда: появившуюся вместе с панелью скринридер мог бы не озвучить */}
      <p role="status" className="sr-only">
        {announcement}
      </p>

      <AnimatePresence>
        {visible && (
          <motion.div
            ref={panelRef}
            role="region"
            aria-label={texts.regionLabel}
            className="fixed inset-x-0 bottom-0 z-30 border-t border-black/8 bg-card/95 shadow-[0_-4px_16px_rgba(0,0,0,0.06)] backdrop-blur
              pb-[env(safe-area-inset-bottom)]"
            initial={prefersReducedMotion ? { opacity: 0 } : { y: 48, opacity: 0 }}
            animate={prefersReducedMotion ? { opacity: 1 } : { y: 0, opacity: 1 }}
            exit={prefersReducedMotion ? { opacity: 0 } : { y: 48, opacity: 0 }}
            transition={prefersReducedMotion ? { duration: 0 } : { duration: 0.25, ease: [0.22, 1, 0.36, 1] }}
          >
            <div className="px-6 md:px-12">
              <div className="mx-auto flex max-w-[var(--container-width)] flex-col gap-2.5 py-3 sm:flex-row sm:items-center sm:justify-between sm:gap-6">
                <p className="text-sm font-medium">{label}</p>
                <Button href={href} size="sm" emphasis="strong" className="w-full shrink-0 sm:w-auto">
                  {texts.proceed}
                  <span aria-hidden>→</span>
                </Button>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}
