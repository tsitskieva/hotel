"use client";

import { useEffect, useId, useRef } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { BookingWidget } from "@/components/booking/BookingWidget";
import { BookingAnnouncer } from "@/components/booking/BookingProvider";

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

function CloseIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      strokeLinecap="round"
      className="w-5 h-5"
      aria-hidden
    >
      <path d="M6 6l12 12M18 6L6 18" />
    </svg>
  );
}

interface Props {
  open: boolean;
  onClose: () => void;
  /** Название выбранного номера — в панели оно единственное указание, на что заявка */
  roomName: string;
}

/**
 * Панель заявки в каталоге: гость не уходит со страницы /rooms и не попадает в отдельный
 * интерфейс — внутри тот же BookingWidget, что и на странице номера (variant="narrow": даты,
 * гости, свёрнутые услуги, итог), только шаг контактов открывается прямо здесь.
 *
 * На десктопе — узкий оверлей справа, на мобильном — панель снизу на всю ширину.
 */
export function BookingDrawer({ open, onClose, roomName }: Props) {
  const panelRef = useRef<HTMLDivElement>(null);
  const restoreFocusRef = useRef<HTMLElement | null>(null);
  const titleId = useId();
  const prefersReducedMotion = useReducedMotion();

  // Скролл страницы под открытой панелью не нужен: на мобильном он «проваливается»
  // сквозь панель и уводит список номеров, пока гость заполняет форму.
  useEffect(() => {
    if (!open) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previous;
    };
  }, [open]);

  // Фокус: запоминаем кнопку «Выбрать номер», уводим фокус в панель и возвращаем при закрытии —
  // иначе после Esc гость оказывается в начале страницы.
  useEffect(() => {
    if (!open) return;
    restoreFocusRef.current = document.activeElement as HTMLElement | null;
    const first = panelRef.current?.querySelector<HTMLElement>(FOCUSABLE);
    first?.focus({ preventScroll: true });

    return () => {
      restoreFocusRef.current?.focus({ preventScroll: true });
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;

    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        onClose();
        return;
      }
      if (e.key !== "Tab") return;

      const nodes = panelRef.current?.querySelectorAll<HTMLElement>(FOCUSABLE);
      if (!nodes || nodes.length === 0) return;
      const first = nodes[0];
      const last = nodes[nodes.length - 1];

      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    }

    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  const slideTransition = prefersReducedMotion
    ? { duration: 0 }
    : { duration: 0.32, ease: [0.22, 1, 0.36, 1] as const };

  return (
    <AnimatePresence>
      {open && (
        <div className="fixed inset-0 z-[60]">
          <motion.button
            type="button"
            aria-label="Закрыть панель заявки"
            onClick={onClose}
            className="absolute inset-0 w-full h-full bg-black/45 cursor-default"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={prefersReducedMotion ? { duration: 0 } : { duration: 0.25 }}
          />

          <motion.div
            ref={panelRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby={titleId}
            /* Мобильный — лист снизу, с md — колонка справа на всю высоту. */
            className="absolute inset-x-0 bottom-0 max-h-[92svh] rounded-t-2xl
              md:inset-y-0 md:left-auto md:right-0 md:max-h-none md:w-[420px] md:rounded-t-none
              bg-card shadow-2xl flex flex-col overflow-hidden"
            initial={prefersReducedMotion ? { opacity: 0 } : { y: "100%" }}
            animate={prefersReducedMotion ? { opacity: 1 } : { y: 0 }}
            exit={prefersReducedMotion ? { opacity: 0 } : { y: "100%" }}
            transition={slideTransition}
          >
            <div className="shrink-0 flex items-start justify-between gap-4 px-5 md:px-6 pt-5 pb-4 border-b border-black/8">
              <div className="min-w-0">
                <p className="text-xs uppercase tracking-wide text-accent">Заявка</p>
                <h2 id={titleId} className="mt-1 text-xl font-semibold truncate">
                  {roomName}
                </h2>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="Закрыть панель заявки"
                className="shrink-0 -mr-1 p-1.5 rounded-lg opacity-60 hover:opacity-100 hover:text-accent transition"
              >
                <CloseIcon />
              </button>
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto">
              <BookingWidget variant="narrow" surface="panel" />
            </div>
            <BookingAnnouncer />
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
