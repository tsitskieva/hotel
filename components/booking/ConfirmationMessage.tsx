"use client";

import Link from "next/link";
import { useEffect, useRef } from "react";
import { useBooking } from "@/components/booking/BookingProvider";
import { useBookingTotals } from "@/components/booking/useBookingTotals";
import {
  formatDateRange,
  formatPrice,
  guestsLabel,
  nightsWord,
} from "@/components/booking/formatting";

export function ConfirmationMessage() {
  const { checkIn, checkOut, nights, adults, children, result, resetBooking, lockRoom } =
    useBooking();
  const { room } = useBookingTotals();
  const headingRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    headingRef.current?.focus({ preventScroll: true });
  }, []);

  if (!result) return null;

  return (
    <div className="max-w-xl py-2">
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
        Бронирование отправлено
      </h3>
      {/* Текст приходит с сервера: он различает мгновенное подтверждение и заявку,
          ожидающую администратора — подменять его на общий «спасибо» нельзя. */}
      <p className="mt-1.5 text-sm opacity-75">{result.message}</p>

      <dl className="mt-5 rounded-xl bg-accent-soft/40 px-4 py-4 text-sm space-y-2">
        <div className="flex justify-between gap-4">
          <dt className="opacity-65">Заявка</dt>
          <dd className="font-medium">№{result.id}</dd>
        </div>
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
          <dt className="opacity-65">Итого</dt>
          <dd className="text-lg font-semibold">{formatPrice(result.total)}</dd>
        </div>
      </dl>

      <div className="mt-5 flex flex-wrap items-center gap-3">
        {/* Страницы деталей брони в проекте нет — вместо неё ведём туда, где
            гостю действительно есть что посмотреть. */}
        {lockRoom || !room ? (
          <Link
            href="/"
            className="rounded-xl bg-accent text-white px-6 py-3 text-sm font-medium hover:brightness-110 transition"
          >
            Вернуться на главную
          </Link>
        ) : (
          <Link
            href={`/rooms/${room.id}`}
            className="rounded-xl bg-accent text-white px-6 py-3 text-sm font-medium hover:brightness-110 transition"
          >
            Перейти к номеру
          </Link>
        )}

        <button
          type="button"
          onClick={resetBooking}
          className="text-sm text-accent font-medium hover:brightness-110 transition"
        >
          Оформить ещё одну бронь
        </button>
      </div>
    </div>
  );
}
