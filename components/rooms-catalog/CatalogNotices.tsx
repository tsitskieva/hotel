"use client";

import { siteConfig } from "@/config/site.config";
import { formatDateRange } from "@/components/booking/formatting";

const telHref = `tel:${siteConfig.contact.phone.replace(/[^+\d]/g, "")}`;

/**
 * На выбранные даты не свободно ничего. Не пустая страница: ниже всё равно показываются все
 * категории в состоянии «занято» — иначе кажется, что таких номеров у отеля вообще нет.
 */
export function AllBusyNotice({
  checkIn,
  checkOut,
  onEditSearch,
}: {
  checkIn: string | null;
  checkOut: string | null;
  onEditSearch: () => void;
}) {
  return (
    <div className="rounded-2xl border border-black/10 bg-accent-soft/40 px-5 py-5 md:px-7 md:py-6" role="status">
      <h3 className="text-xl font-semibold">
        На {checkIn && checkOut ? formatDateRange(checkIn, checkOut) : "эти даты"} свободных номеров
        нет
      </h3>
      <p className="mt-2 text-sm opacity-75 max-w-[560px]">
        Попробуйте сдвинуть даты на день-два или напишите нам — подскажем ближайшие свободные
        и поможем с размещением.
      </p>
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={onEditSearch}
          className="rounded-xl bg-accent text-white px-5 py-2.5 text-sm font-medium hover:brightness-110 transition"
        >
          Изменить даты
        </button>
        <a
          href={telHref}
          className="rounded-xl border border-accent/40 text-accent px-5 py-2.5 text-sm font-medium hover:bg-accent-soft/70 transition"
        >
          Связаться с отелем
        </a>
      </div>
    </div>
  );
}

/**
 * Проверить занятость не удалось. Тон тот же, что в виджете на главной: это не тупик —
 * заявку можно отправить, отель подтвердит даты при обработке.
 */
export function AvailabilityErrorNotice({ onRetry }: { onRetry: () => void }) {
  return (
    <p
      className="rounded-xl bg-accent-soft/50 px-4 py-3 text-sm text-foreground/80"
      role="status"
    >
      Не удалось проверить занятость.{" "}
      <button type="button" onClick={onRetry} className="text-accent font-medium underline">
        Повторить
      </button>{" "}
      — или продолжайте: отель подтвердит даты при обработке заявки.
    </p>
  );
}
