"use client";

import { useEffect, useRef } from "react";
import { Button } from "@/components/ui/Button";
import { primaryTone } from "@/components/booking-flow/buttonTones";
import type { BannerText } from "@/components/booking-flow/flowTexts";

function GuestsIcon() {
  return (
    <svg aria-hidden viewBox="0 0 24 24" className="h-[22px] w-[22px]" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="9" cy="8" r="3.5" />
      <path d="M2.5 20c0-3.6 2.9-6 6.5-6s6.5 2.4 6.5 6M15.5 4.7a3.5 3.5 0 0 1 0 6.6M17.5 14.3c2.4.7 4 2.8 4 5.7" />
    </svg>
  );
}

function OkIcon() {
  return (
    <svg aria-hidden viewBox="0 0 24 24" className="h-[22px] w-[22px]" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
      <path d="M5 12.5l4.5 4.5L19 7.5" />
    </svg>
  );
}

/**
 * Плашка расселения: над списком номеров, прилипает под шапкой, пока гость работает с номерами. Цвет сменяется плавно,
 * ключ на корне не нужен: разметка одна на все состояния. `attention` — гость нажал «Продолжить», когда не всё готово:
 * толстая рамка; `pulseKey` перезапускает лёгкий пульс на повторное нажатие (без него при reduced-motion).
 */
export function PlacementBanner({
  id,
  banner,
  attention,
  pulseKey,
  continueLabel,
  checking,
  onContinue,
}: {
  id: string;
  banner: BannerText;
  attention: boolean;
  pulseKey: number;
  continueLabel: string;
  /** Идёт проверка наличия: плашка остаётся на месте, чтобы список не прыгал, но продолжить пока нельзя */
  checking: boolean;
  onContinue: () => void;
}) {
  const ok = banner.tone === "ok";
  const box = useRef<HTMLDivElement>(null);

  // Элемент с фокусом браузер прокручивает с учётом этого отступа: иначе он окажется под прилипшей плашкой
  useEffect(() => {
    const element = box.current;
    if (!element) return;
    const root = document.documentElement;
    const update = () => root.style.setProperty("scroll-padding-top", `calc(var(--header-height) + ${element.offsetHeight + 16}px)`);
    update();
    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => {
      observer.disconnect();
      root.style.removeProperty("scroll-padding-top");
    };
  }, []);

  return (
    <div ref={box} id={id} className="sticky top-[calc(var(--header-height)+8px)] z-20 mt-4 scroll-mt-[calc(var(--header-height)+16px)]">
      <div
        key={pulseKey}
        role="status"
        data-tone={ok ? "ok" : "action"}
        data-attention={attention}
        className="booking-banner flex flex-wrap items-center gap-x-3.5 gap-y-3 rounded-2xl px-4 py-3.5 shadow-[0_10px_30px_rgba(42,33,27,0.1)] md:px-[18px]"
      >
        <span className="booking-banner-icon flex h-9 w-9 shrink-0 items-center justify-center rounded-full md:h-11 md:w-11">{ok ? <OkIcon /> : <GuestsIcon />}</span>
        <div className="min-w-0 flex-1 basis-0">
          <p className="text-[15px] font-bold leading-snug md:text-[17px]">{banner.title}</p>
          {/* На телефоне плашка закреплена вместе с шапкой и нижней панелью: две строки, иначе номеру не остаётся экрана. Экранный диктор читает текст целиком */}
          <p className="text-[13px] leading-snug max-md:line-clamp-2 md:text-sm">{banner.text}</p>
        </div>
        {/* На телефоне та же кнопка уже есть в нижней панели */}
        {ok && (
          <div className="hidden md:block">
            <Button emphasis="strong" aria-disabled={checking} className={`aria-disabled:opacity-45 ${primaryTone}`} onClick={() => !checking && onContinue()}>
              {continueLabel} <span aria-hidden>→</span>
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}
