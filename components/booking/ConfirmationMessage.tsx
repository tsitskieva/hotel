"use client";

import { useEffect, useRef } from "react";
import { siteConfig } from "@/config/site.config";
import { Button } from "@/components/ui/Button";
import { CopyLinkButton } from "@/components/booking/CopyLinkButton";
import { rememberRequest } from "@/components/booking/requestMemory";
import { guestRequestPath } from "@/lib/guestLink";
import { useBooking } from "@/components/booking/BookingProvider";
import { useBookingTotals } from "@/components/booking/useBookingTotals";
import {
  formatDateRange,
  formatPrice,
  guestsLabel,
  nightsWord,
} from "@/components/booking/formatting";

interface Props {
  /**
   * Раскладка в две колонки на lg: (текст+ссылка+кнопки слева, сводка справа) — только на
   * главной, где секция занимает всю ширину и одна узкая колонка оставляла пустую половину.
   * В панели каталога и на странице номера виджет и так в узкой колонке — там не нужно.
   */
  wide?: boolean;
}

export function ConfirmationMessage({ wide = false }: Props) {
  const { checkIn, checkOut, nights, adults, children, result, resetBooking, lockRoom } =
    useBooking();
  const { room } = useBookingTotals();
  const headingRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    headingRef.current?.focus({ preventScroll: true });
  }, []);

  /**
   * Заявка остаётся в браузере: почта необязательна, и у гостя без неё закрытая вкладка
   * означала бы потерянную ссылку. При следующем заходе о ней напомнит RequestReminder.
   */
  useEffect(() => {
    if (result) rememberRequest({ id: result.id, token: result.requestToken });
  }, [result]);

  if (!result) return null;

  const requestPath = guestRequestPath(result.requestToken);
  const requestUrl =
    typeof window === "undefined"
      ? requestPath
      : new URL(requestPath, window.location.origin).toString();

  return (
    <div className={`py-2 ${wide ? "" : "max-w-xl"}`}>
      {/* На широком варианте (только главная) — текст с кнопками слева, сводка справа;
          на узком (панель каталога, страница номера) и на мобильном — одна колонка, сводка
          в конце, после кнопок. Обёртка ничего не меняет, когда wide=false: без её
          grid-классов dl просто идёт следующим блоком в естественном потоке. */}
      <div
        className={wide ? "lg:grid lg:grid-cols-[minmax(0,1fr)_320px] lg:gap-x-8 lg:items-start" : undefined}
      >
        <div className={wide ? "lg:max-w-2xl" : undefined}>
          <span
            aria-hidden
            className="inline-flex items-center justify-center w-12 h-12 rounded-full bg-accent text-white"
          >
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth={2.5}
              strokeLinecap="round"
              strokeLinejoin="round"
              className="w-6 h-6"
            >
              <path d="M5 13l4 4L19 7" />
            </svg>
          </span>

          <h3
            ref={headingRef}
            tabIndex={-1}
            className="mt-4 text-xl md:text-2xl font-semibold focus:outline-none"
          >
            {/* Номер заявки — только у обычной заявки (BOOKING_MODE=pending, демо-режим по
                умолчанию). Режим instant подтверждает бронь сразу, а не принимает заявку —
                заголовок для него не менялся и раньше. */}
            {result.status === "pending" ? `Заявка №${result.id} отправлена` : "Заявка отправлена"}
          </h3>
          {/* Текст приходит с сервера: он различает мгновенное подтверждение и заявку,
              ожидающую администратора — подменять его на общий «спасибо» нельзя. */}
          <p className="mt-1.5 text-sm opacity-75">{result.message}</p>

          {/* Ссылка на заявку — то, ради чего экран вообще существует: по ней гость в любой
              момент проверит статус. Поэтому она крупная и стоит выше кнопок навигации. */}
          <div className="mt-5 rounded-xl border border-accent/30 bg-card px-4 py-4">
            <p className="text-sm font-medium">Ссылка на вашу заявку</p>
            <p className="mt-2 text-sm break-all">
              <a href={requestPath} className="text-accent underline underline-offset-2">
                {requestUrl}
              </a>
            </p>
            <div className="mt-3">
              <CopyLinkButton path={requestPath} label="Скопировать ссылку" variant="outline" size="sm" />
            </div>
            <p className="mt-3 text-sm opacity-75">{siteConfig.booking.guestPage.saveLinkHint}</p>

            {/* Строка про письмо — только когда письмо действительно ушло: сервер сообщает
                адрес лишь в этом случае. Гость без почты и гость, чьё письмо не отправилось,
                не должны ждать того, чего не будет. */}
            {result.emailSentTo && (
              <p className="mt-2 text-sm opacity-75">
                {siteConfig.booking.messages.emailSent(result.emailSentTo)}
              </p>
            )}
          </div>

          <div className="mt-5 flex flex-wrap items-center gap-3">
            <Button href={requestPath} size="sm">
              Открыть страницу заявки
            </Button>

            {!lockRoom && room && (
              <a
                href={`/rooms/${room.id}`}
                className="text-sm text-accent font-medium hover:brightness-110 transition"
              >
                Перейти к номеру
              </a>
            )}

            <button
              type="button"
              onClick={resetBooking}
              className="text-sm text-accent font-medium hover:brightness-110 transition"
            >
              Отправить ещё одну заявку
            </button>
          </div>
        </div>

        <dl className={`mt-5 rounded-xl bg-accent-soft/40 px-4 py-4 text-sm space-y-2 ${wide ? "lg:mt-0" : ""}`}>
          {room && (
            <div className="flex justify-between gap-4">
              <dt className="opacity-65">Номер</dt>
              <dd className="font-medium text-right">{room.name}</dd>
            </div>
          )}
          {checkIn && checkOut && (
            <div className="flex justify-between gap-4">
              <dt className="opacity-65">Даты</dt>
              <dd className="font-medium text-right">
                {formatDateRange(checkIn, checkOut)} · {nights} {nightsWord(nights)}
              </dd>
            </div>
          )}
          <div className="flex justify-between gap-4">
            <dt className="opacity-65">Гости</dt>
            <dd className="font-medium text-right">{guestsLabel(adults, children)}</dd>
          </div>
          <div className="flex justify-between gap-4 pt-2 border-t border-black/10">
            <dt className="opacity-65">Предварительная стоимость</dt>
            <dd className="text-lg font-semibold">{formatPrice(result.total)}</dd>
          </div>
        </dl>
      </div>
    </div>
  );
}
