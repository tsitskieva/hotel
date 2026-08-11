"use client";

import { useId, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { siteConfig } from "@/config/site.config";
import { useBooking } from "@/components/booking/BookingProvider";
import { formatPrice } from "@/components/booking/formatting";
import type { ServiceUnit } from "@/types";

/** Разовая услуга подписи не требует — цена без пояснения и так читается как разовая. */
const unitLabel: Record<ServiceUnit, string> = {
  once: "",
  per_night: "за ночь",
  per_person: "с человека",
  per_person_per_night: "с человека за ночь",
};

function PlusIcon({ open }: { open: boolean }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      strokeLinecap="round"
      className={`w-5 h-5 shrink-0 text-accent transition-transform duration-300 ${
        open ? "rotate-45" : ""
      }`}
      aria-hidden
    >
      <path d="M12 5v14M5 12h14" />
    </svg>
  );
}

/**
 * Доп. услуги свёрнуты по умолчанию: в правой колонке они занимали больше места,
 * чем всё остальное вместе, и отодвигали итог с кнопкой. Сам список, цены и
 * пересчёт стоимости не изменились — меняется только момент его показа.
 */
export function UpsellList() {
  const { upsellIds, toggleUpsell } = useBooking();
  const [open, setOpen] = useState(false);
  const prefersReducedMotion = useReducedMotion();

  const baseId = useId();
  const panelId = `${baseId}-panel`;
  const triggerId = `${baseId}-trigger`;

  const copy = siteConfig.directBooking.servicesAccordion;
  const selectedCount = upsellIds.length;
  const selectedNames = siteConfig.services
    .filter((service) => upsellIds.includes(service.id))
    .map((service) => service.name)
    .join(", ");

  const title =
    selectedCount > 0 ? `${copy.selectedLabel} · ${selectedCount} выбрано` : copy.closedLabel;
  const subtitle = selectedCount > 0 ? selectedNames : copy.hint;

  return (
    <div className="rounded-xl border border-black/10">
      <h3>
        <button
          type="button"
          id={triggerId}
          aria-expanded={open}
          aria-controls={panelId}
          onClick={() => setOpen((v) => !v)}
          className="w-full flex items-center justify-between gap-3 px-3.5 py-2.5 text-left
            cursor-pointer hover:text-accent transition-colors
            focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent"
        >
          <span className="min-w-0">
            {/* font-sans: глобальный стиль даёт h1–h4 serif, но это строка
                управления формой, а не заголовок блока */}
            <span className="block font-sans text-sm font-semibold">{title}</span>
            <span className="block font-sans mt-0.5 text-xs opacity-60 truncate">{subtitle}</span>
          </span>
          <PlusIcon open={open} />
        </button>
      </h3>

      <AnimatePresence initial={false}>
        {open && (
          <motion.div
            key="panel"
            id={panelId}
            role="region"
            aria-labelledby={triggerId}
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={
              prefersReducedMotion ? { duration: 0 } : { duration: 0.38, ease: [0.22, 1, 0.36, 1] }
            }
            className="overflow-hidden"
          >
            <div className="px-3.5 pb-1.5 pt-1 border-t border-black/8">
              {siteConfig.services.map((service) => (
                <label
                  key={service.id}
                  className="flex items-center gap-3 py-2 border-b border-black/8 last:border-0 cursor-pointer group"
                >
                  <input
                    type="checkbox"
                    checked={upsellIds.includes(service.id)}
                    onChange={() => toggleUpsell(service.id)}
                    className="accent-[var(--accent)] w-4 h-4 shrink-0"
                  />
                  <span className="flex-1 min-w-0 text-sm group-hover:text-accent transition-colors">
                    {service.name}
                  </span>
                  <span className="shrink-0 text-xs opacity-60 whitespace-nowrap">
                    {formatPrice(service.price)} {unitLabel[service.unit]}
                  </span>
                </label>
              ))}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
