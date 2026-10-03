"use client";

import { useEffect, useRef } from "react";
import { siteConfig } from "@/config/site.config";
import { Button } from "@/components/ui/Button";
import { BookingSummaryCard } from "@/components/booking/BookingSummaryCard";
import { CopyLinkButton } from "@/components/booking/CopyLinkButton";
import { ShareLinkButton } from "@/components/booking/ShareLinkButton";
import { rememberRequest } from "@/components/booking/requestMemory";
import { guestRequestPath } from "@/lib/guestLink";
import { useBooking } from "@/components/booking/BookingProvider";
import { useBookingTotals } from "@/components/booking/useBookingTotals";

interface Props {
  /**
   * Раскладка в две колонки на lg: (текст+ссылка+кнопки слева, сводка справа) — только на
   * главной, где секция занимает всю ширину и одна узкая колонка оставляла пустую половину.
   * В панели каталога и на странице номера виджет и так в узкой колонке — там не нужно.
   */
  wide?: boolean;
}

export function ConfirmationMessage({ wide = false }: Props) {
  const { result, resetBooking, lockRoom } = useBooking();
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
  const share = siteConfig.booking.shareRequest({
    id: result.id,
    hotelName: siteConfig.business.name,
  });

  return (
    <div className={`py-2 ${wide ? "" : "max-w-xl"}`}>
      {/* На широком варианте (только главная) — текст с кнопками слева, сводка справа;
          на узком (панель каталога, страница номера) и на мобильном — одна колонка, сводка
          в конце, после кнопок. Обёртка ничего не меняет, когда wide=false: без её
          grid-классов карточка просто идёт следующим блоком в естественном потоке.
          Без items-start (стандартное stretch): колонки одной высоты при любой длине
          текста слева, карточка сама распределяет освободившееся место у себя внутри. */}
      <div
        className={wide ? "lg:grid lg:grid-cols-[minmax(0,1fr)_340px] lg:grid-rows-[auto_1fr] lg:gap-x-10" : undefined}
      >
        <div className={wide ? "lg:col-start-1 lg:row-start-1 lg:max-w-2xl" : undefined}>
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

          {/* Блок про сохранение заявки — то, ради чего экран вообще существует. Полный адрес
              со случайным токеном на экране не показываем: гостю его незачем читать, только
              сохранить, а «Открыть» здесь — главное действие экрана. */}
          <div className="mt-5 rounded-xl border border-accent/30 bg-card px-4 py-4">
            <p className="text-sm font-medium">Страница вашей заявки</p>
            <p className="mt-1.5 text-sm opacity-75">{siteConfig.booking.guestPage.saveLinkHint}</p>

            {/* В одну колонку — кнопки в столбик и одной ширины (край не рваный); на lg —
                в ряд, каждая по содержимому, как и было. */}
            <div className="mt-3 flex flex-col gap-3 lg:flex-row lg:flex-wrap">
              <Button href={requestPath} emphasis="strong" size="sm" className="w-full lg:w-auto">
                Открыть страницу заявки
              </Button>
              <CopyLinkButton
                path={requestPath}
                label="Скопировать ссылку"
                variant="outline"
                size="sm"
                className="w-full lg:w-auto"
              />
              <ShareLinkButton
                path={requestPath}
                title={share.title}
                text={share.text}
                label="Отправить себе"
                variant="outline"
                size="sm"
                className="w-full lg:w-auto"
              />
            </div>

            {/* Строка про письмо — только когда письмо действительно ушло: сервер сообщает
                адрес лишь в этом случае. Гость без почты и гость, чьё письмо не отправилось,
                не должны ждать того, чего не будет. */}
            {result.emailSentTo && (
              <p className="mt-3 text-sm opacity-75">
                {siteConfig.booking.messages.emailSent(result.emailSentTo)}
              </p>
            )}
          </div>
        </div>

        {/* Карточка — второй грид-item в DOM, но третий по месту в одну колонку было бы
            неверно: «Перейти к номеру»/«Отправить ещё одну заявку» идут ниже неё, поэтому
            сама карточка должна стоять между блоком ссылки и второстепенными ссылками
            в DOM-порядке. На lg явное col-start/row-start возвращает её на своё место
            (вторая колонка, во всю высоту первой), не завися от DOM-порядка. */}
        <div
          className={
            wide
              ? "mt-5 lg:mt-0 lg:col-start-2 lg:row-start-1 lg:row-span-2"
              : "mt-5"
          }
        >
          <BookingSummaryCard
            variant="success"
            wide={wide}
            // Номер — только у обычной заявки, тем же условием, что и заголовок выше:
            // instant подтверждает бронь сразу, а не заводит заявку с номером на рассмотрение.
            requestId={result.status === "pending" ? result.id : undefined}
            totalOverride={result.total}
          />
        </div>

        {/* В одну колонку — после карточки, самое последнее на экране. На lg — под блоком
            ссылки, там же, где и раньше (col1, вторая строка — рядом с картой). */}
        <div
          className={
            wide
              ? "mt-5 flex flex-wrap items-center gap-3 lg:col-start-1 lg:row-start-2 lg:self-start"
              : "mt-5 flex flex-wrap items-center gap-3"
          }
        >
          {!lockRoom && room && (
            <a
              href={`/rooms/${room.slug}`}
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
    </div>
  );
}
