"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { motion, useReducedMotion } from "motion/react";
import {
  forgetRequest,
  readRememberedRequest,
  type RememberedRequest,
} from "@/components/booking/requestMemory";
import { guestRequestApiPath, guestRequestPath } from "@/lib/guestLink";

/**
 * Напоминание о заявке при следующем заходе на сайт — раздел 9 файла состояния проекта.
 *
 * Писем нет, и гость, закрывший вкладку, остаётся без ссылки на свою заявку. Браузер её
 * помнит (components/booking/requestMemory.ts), и сайт молча возвращает её владельцу.
 *
 * ЖИВОСТЬ СПРАШИВАЕТСЯ У СЕРВЕРА. Статус меняет администратор, и в браузере об этом нет
 * ни слова: по локальным данным нельзя отличить заявку в работе от отменённой неделю назад.
 * Закрытая заявка и просроченная ссылка отвечают 404 — тогда запись стирается, и
 * напоминание больше не появляется никогда.
 *
 * ГДЕ ПОКАЗЫВАЕТСЯ. Плавающая полоса внизу, а не в потоке под шапкой: на главной hero
 * заезжает под шапку отрицательным margin-top — полоса в потоке ломала бы первый экран.
 * Внизу постоянна только панель подборки каталога — напоминание встаёт над ней. Панель заявки
 * и лайтбокс перекрывают напоминание своими оверлеями, когда открыты.
 */

/** Пока вкладка жива, закрытое напоминание не возвращается */
const DISMISS_KEY = "hotel.request.dismissed";

function wasDismissed(): boolean {
  try {
    return sessionStorage.getItem(DISMISS_KEY) === "1";
  } catch {
    return false;
  }
}

function rememberDismissal(): void {
  try {
    sessionStorage.setItem(DISMISS_KEY, "1");
  } catch {
    // Не запомнили — напоминание вернётся на следующей странице. Не повод падать.
  }
}

export function RequestReminder() {
  const pathname = usePathname();
  const prefersReducedMotion = useReducedMotion();
  const [entry, setEntry] = useState<RememberedRequest | null>(null);
  const [dismissed, setDismissed] = useState(false);

  // На самой странице заявки напоминать о ней незачем. На оформлении тоже: полоса закрыла бы главную кнопку шага,
  // а отправленная заявка и её ссылка уже на экране успеха
  const hiddenHere = pathname.startsWith("/request/") || pathname === "/booking";

  useEffect(() => {
    if (hiddenHere) return;

    const remembered = readRememberedRequest();
    if (!remembered || wasDismissed()) return;

    const aborted = new AbortController();
    fetch(guestRequestApiPath(remembered.token), { signal: aborted.signal })
      .then((response) => {
        if (response.ok) return setEntry(remembered);
        // 404 — заявка закрыта, ссылка просрочена или токена нет: помнить больше нечего
        if (response.status === 404) forgetRequest();
      })
      .catch(() => {
        // Нет связи — молчим. Сайт без напоминания работает как раньше, а стирать
        // запись из-за сетевой ошибки нельзя: заявка может быть жива.
      });

    return () => aborted.abort();
  }, [hiddenHere]);

  // `hiddenHere` проверяется и здесь, а не только в эффекте: переход по ссылке внутри
  // сайта не размонтирует компонент, и уже показанное напоминание осталось бы висеть
  // поверх той самой заявки, на которую оно ведёт.
  if (hiddenHere || !entry || dismissed) return null;

  return (
    <motion.div
      initial={prefersReducedMotion ? false : { opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: prefersReducedMotion ? 0 : 0.3, delay: prefersReducedMotion ? 0 : 0.6 }}
      /* Правый нижний угол свободен на всех страницах сайта, кроме каталога с непустой
         подборкой: там внизу панель подборки, и напоминание встаёт над ней (её высота —
         --bottom-bar-height, ShortlistBar). На телефоне полоса тянется во всю ширину,
         чтобы строка не переносилась. */
      className="fixed bottom-[calc(1rem+var(--bottom-bar-height,0px))] right-4 left-4 sm:left-auto sm:max-w-sm z-30 pb-[env(safe-area-inset-bottom)]"
    >
      <div className="flex items-center gap-3 rounded-2xl bg-card shadow-lg border border-black/10 px-4 py-3">
        <p className="text-sm leading-snug">
          У вас есть заявка №{entry.id}.{" "}
          <Link
            href={guestRequestPath(entry.token)}
            className="text-accent font-medium underline underline-offset-2"
          >
            Посмотреть статус
          </Link>
        </p>
        <button
          type="button"
          onClick={() => {
            rememberDismissal();
            setDismissed(true);
          }}
          aria-label="Скрыть напоминание о заявке"
          className="ml-auto shrink-0 rounded-lg p-1.5 opacity-60 hover:opacity-100 hover:bg-accent-soft/60 transition"
        >
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth={1.5}
            strokeLinecap="round"
            className="w-4 h-4"
            aria-hidden
          >
            <path d="M6 6l12 12M18 6L6 18" />
          </svg>
        </button>
      </div>
    </motion.div>
  );
}
