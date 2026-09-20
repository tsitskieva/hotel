"use client";

import Image from "next/image";
import Link from "next/link";
import { useId, useState } from "react";
import { siteConfig } from "@/config/site.config";
import { useCatalog } from "@/components/catalog/CatalogProvider";
import { useBooking } from "@/components/booking/BookingProvider";
import { formatDateRange, formatPrice, guestsLabel } from "@/components/booking/formatting";
import { withStay } from "@/components/booking/stayParams";

function ChevronRightIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      strokeLinecap="round"
      strokeLinejoin="round"
      className="w-4 h-4"
      aria-hidden
    >
      <path d="M9 6l6 6-6 6" />
    </svg>
  );
}

export function RoomOptionList() {
  const { rooms } = useCatalog();
  const {
    checkIn,
    checkOut,
    adults,
    children,
    selectedRoomId,
    setSelectedRoomId,
    availability,
  } = useBooking();

  const [showAll, setShowAll] = useState(false);
  const groupName = useId();
  const headingId = useId();

  const { status, unavailableRoomIds } = availability;
  const allBusy = status === "ready" && unavailableRoomIds.length === rooms.length;

  const subtitle = [
    checkIn && checkOut ? formatDateRange(checkIn, checkOut) : null,
    guestsLabel(adults, children),
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <div>
      <h3 id={headingId} className="font-sans! text-base font-semibold">
        Подходящие варианты
      </h3>
      <p className="mt-1 text-sm opacity-65">{subtitle}</p>

      <AvailabilityNotice />

      {!allBusy && (
        <div
          role="radiogroup"
          aria-labelledby={headingId}
          aria-busy={status === "loading"}
          className={`mt-4 flex flex-col gap-2 transition-opacity ${
            status === "loading" ? "opacity-60" : ""
          }`}
        >
          {rooms.map((room, index) => {
            const selected = room.id === selectedRoomId;
            const unavailable = unavailableRoomIds.includes(room.id);
            /* На мобильном по умолчанию видна одна карточка — выбранная, а пока
               выбора нет (даты ещё проверяются) — первая в списке. */
            const visibleOnMobile = showAll || selected || (!selectedRoomId && index === 0);

            return (
              <div
                key={room.id}
                className={`group relative items-center gap-3 rounded-xl border p-2.5 md:p-3 transition-colors
                  has-[input:checked]:border-accent/60 has-[input:checked]:bg-accent-soft/35
                  has-[input:focus-visible]:ring-2 has-[input:focus-visible]:ring-accent/50
                  ${unavailable ? "border-black/8 opacity-55" : "border-black/10 hover:border-accent/35"}
                  ${visibleOnMobile ? "flex" : "hidden lg:flex"}`}
              >
                <label
                  className={`flex flex-1 min-w-0 items-center gap-3 ${
                    unavailable ? "cursor-not-allowed" : "cursor-pointer"
                  }`}
                >
                  <input
                    type="radio"
                    name={groupName}
                    value={room.id}
                    checked={selected}
                    disabled={unavailable}
                    onChange={() => setSelectedRoomId(room.id)}
                    className="sr-only"
                  />
                  <span
                    aria-hidden
                    className={`shrink-0 w-5 h-5 rounded-full border flex items-center justify-center transition-colors
                      ${selected ? "border-accent bg-accent" : "border-black/25 bg-transparent"}`}
                  >
                    {selected && (
                      <svg
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="white"
                        strokeWidth={3}
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        className="w-3 h-3"
                      >
                        <path d="M5 13l4 4L19 7" />
                      </svg>
                    )}
                  </span>

                  <span className="relative shrink-0 block w-[68px] h-[52px] md:w-24 md:h-[70px] rounded-lg overflow-hidden">
                    {/* alt пустой намеренно: название номера стоит рядом текстом,
                        дублировать его для скринридера незачем. */}
                    <Image src={room.photo} alt="" fill unoptimized className="object-cover" />
                  </span>

                  {/* До md цена уходит под описание: в 390px отдельная колонка
                      справа сжимала название до «Ста…». С md — колонкой справа,
                      как на десктопе. */}
                  <span className="flex-1 min-w-0 md:flex md:items-center md:gap-3">
                    <span className="block md:flex-1 md:min-w-0">
                      <span className="block font-semibold leading-tight md:truncate">{room.name}</span>
                      {/* Вместимость сюда не выносим: на 1024 строка обрезалась,
                          а о нехватке мест гость всё равно узнаёт из предупреждения
                          под счётчиком гостей. */}
                      <span className="block mt-0.5 text-xs opacity-65 md:truncate">
                        {room.area} м² · {room.layoutDetail}
                      </span>
                      <span className="block mt-0.5 text-xs opacity-65">
                        {unavailable ? "Предварительно занят на эти даты" : room.highlight}
                      </span>
                    </span>

                    <span className="block mt-1 md:mt-0 md:shrink-0 md:text-right">
                      <span className="text-sm md:text-base font-semibold whitespace-nowrap">
                        от {formatPrice(room.pricePerNight)}
                      </span>
                      <span className="md:block text-xs opacity-60"> /ночь</span>
                    </span>
                  </span>
                </label>

                <Link
                  href={withStay(`/rooms/${room.id}`, { checkIn, checkOut, adults, children })}
                  aria-label={`Подробнее о номере «${room.name}»`}
                  className="shrink-0 p-1.5 rounded-lg opacity-40 hover:opacity-100 hover:text-accent transition"
                >
                  <ChevronRightIcon />
                </Link>
              </div>
            );
          })}
        </div>
      )}

      {!allBusy && (
        <button
          type="button"
          onClick={() => setShowAll((v) => !v)}
          className="lg:hidden mt-3 text-sm text-accent font-medium"
        >
          {showAll ? "Свернуть список ↑" : "Показать другие номера ↓"}
        </button>
      )}

      {/* Каталог сравнивает категории построчно — даты и гостей несём с собой в query. */}
      <Link
        href={withStay("/rooms", { checkIn, checkOut, adults, children })}
        className="hidden lg:inline-flex items-center gap-2 mt-4 text-sm text-accent font-medium hover:brightness-110 transition"
      >
        Сравнить номера
        <span aria-hidden>→</span>
      </Link>
    </div>
  );
}

/** Состояния проверки занятости: идёт / не удалось / всё занято. */
function AvailabilityNotice() {
  const { rooms } = useCatalog();
  const { availability, retryAvailability, setStep } = useBooking();
  const allBusy =
    availability.status === "ready" &&
    availability.unavailableRoomIds.length === rooms.length;

  if (availability.status === "loading") {
    return (
      <p className="mt-3 text-sm opacity-65" role="status">
        Проверяем, что свободно на эти даты…
      </p>
    );
  }

  if (availability.status === "error") {
    return (
      <p className="mt-3 text-sm text-foreground/80 rounded-lg bg-accent-soft/50 px-3 py-2" role="status">
        Не удалось проверить занятость.{" "}
        <button type="button" onClick={retryAvailability} className="text-accent font-medium underline">
          Повторить
        </button>
        {" "}— или продолжайте: отель подтвердит даты при обработке заявки.
      </p>
    );
  }

  if (allBusy) {
    return (
      <div className="mt-4 rounded-xl border border-black/10 bg-accent-soft/40 px-4 py-4" role="status">
        <p className="font-medium">На эти даты свободных номеров нет</p>
        <p className="mt-1 text-sm opacity-70">
          Попробуйте сдвинуть даты или напишите нам — подскажем ближайшие свободные.
        </p>
        <div className="mt-3 flex flex-wrap items-center gap-4">
          <button
            type="button"
            onClick={() => setStep("search")}
            className="rounded-xl bg-accent text-white px-5 py-2.5 text-sm font-medium hover:brightness-110 transition"
          >
            Изменить даты
          </button>
          <a
            href={`tel:${siteConfig.contact.phone.replace(/[^+\d]/g, "")}`}
            className="text-sm text-accent font-medium hover:brightness-110 transition"
          >
            {siteConfig.contact.phone}
          </a>
        </div>
      </div>
    );
  }

  return null;
}
