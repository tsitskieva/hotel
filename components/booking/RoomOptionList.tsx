"use client";

import Image from "next/image";
import Link from "next/link";
import { useCallback, useId, useRef, useState } from "react";
import { siteConfig } from "@/config/site.config";
import { isSvg } from "@/lib/roomPhotos";
import { useCatalog } from "@/components/catalog/CatalogProvider";
import { useBooking } from "@/components/booking/BookingProvider";
import {
  formatDateRange,
  formatPrice,
  guestsGenitiveLabel,
  guestsLabel,
} from "@/components/booking/formatting";
import { withStay } from "@/components/booking/stayParams";
import { GroupStayNotice } from "@/components/booking/GroupStayNotice";
import { AllBusyNotice, NoneForGuestsNotice } from "@/components/booking/SearchNotices";
import { AnyNearestDates, RoomNearestDates } from "@/components/booking/NearestDates";
import {
  freeSmallCapacity,
  maxRoomCapacity,
  outcomeHeading,
  roomBlockReason,
  roomsOnSale,
  searchOutcome,
} from "@/components/booking/roomReasons";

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
    party,
    adults,
    children,
    selectedRoomId,
    setSelectedRoomId,
    availability,
    guests,
  } = useBooking();

  const [showAll, setShowAll] = useState(false);
  const groupName = useId();
  const headingId = useId();
  const headingRef = useRef<HTMLHeadingElement>(null);

  // Выбраны предложенные даты: кнопка исчезла вместе с причиной — фокус на заголовок списка
  const focusList = useCallback(() => {
    requestAnimationFrame(() => headingRef.current?.focus());
  }, []);

  const { status } = availability;
  const outcome = searchOutcome(rooms, { availability, guests, hasDates: Boolean(checkIn && checkOut) });
  const statusTexts = siteConfig.booking.unavailable.roomStatus;

  const subtitle = [
    checkIn && checkOut ? formatDateRange(checkIn, checkOut) : null,
    guestsLabel(adults, children),
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <div>
      <h3 id={headingId} ref={headingRef} tabIndex={-1} className="font-sans! text-base font-semibold focus:outline-none">
        {outcomeHeading(outcome, guests) ?? siteConfig.booking.unavailable.list.available}
      </h3>
      <p className="mt-1 text-sm opacity-65">{subtitle}</p>

      <AvailabilityNotice onDatesPicked={focusList} />

      {/* Список остаётся и когда занято всё: иначе кажется, что таких номеров у отеля нет,
          а у занятой категории видны её ближайшие свободные даты */}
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
          // Та же причина, что в каталоге: занят, мал для гостей или снят с продажи
          const reason = roomBlockReason(room, { availability, guests });
          const unavailable = reason !== null;
          const reasonText =
            reason === "busy"
              ? statusTexts.busy
              : reason === "capacity"
                ? statusTexts.capacity({ guestsLabel: guestsGenitiveLabel(room.capacity) })
                : reason === "withdrawn"
                  ? statusTexts.withdrawn
                  : null;
          /* На мобильном по умолчанию видна одна карточка — выбранная, а пока
             выбора нет (даты ещё проверяются) — первая в списке. */
          const visibleOnMobile = showAll || selected || (!selectedRoomId && index === 0);

          return (
            <div key={room.id} className={visibleOnMobile ? "" : "hidden lg:block"}>
              <div
                className={`group relative flex items-center gap-3 rounded-xl border p-2.5 md:p-3 transition-colors
                  has-[input:checked]:border-accent/60 has-[input:checked]:bg-accent-soft/35
                  has-[input:focus-visible]:ring-2 has-[input:focus-visible]:ring-accent/50
                  ${unavailable ? "border-black/8 opacity-55" : "border-black/10 hover:border-accent/35"}`}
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
                    <Image src={room.photo} alt="" fill unoptimized={isSvg(room.photo)} sizes="(min-width: 768px) 96px, 68px" className="object-cover" />
                  </span>

                  {/* До md цена уходит под описание: в 390px отдельная колонка
                      справа сжимала название до «Ста…». С md — колонкой справа,
                      как на десктопе. */}
                  <span className="flex-1 min-w-0 md:flex md:items-center md:gap-3">
                    <span className="block md:flex-1 md:min-w-0">
                      <span className="block font-semibold leading-tight md:truncate">{room.name}</span>
                      {/* Характеристики первого уровня — те же, что на карточке; не выбраны — строки нет */}
                      {room.cardSpecs.length > 0 && (
                        <span className="block mt-0.5 text-xs opacity-65 md:truncate">
                          {room.cardSpecs.map((spec) => spec.value).join(" · ")}
                        </span>
                      )}
                      {/* Причина встаёт на место описания — так же, как в каталоге: номер, куда
                          гости не помещаются, не выбирается, и строка говорит почему */}
                      {(reasonText ?? room.highlight) && (
                        <span className="block mt-0.5 text-xs opacity-65">{reasonText ?? room.highlight}</span>
                      )}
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
                  href={withStay(`/rooms/${room.slug}`, { checkIn, checkOut, party })}
                  aria-label={`Подробнее о номере «${room.name}»`}
                  className="shrink-0 p-1.5 rounded-lg opacity-40 hover:opacity-100 hover:text-accent transition"
                >
                  <ChevronRightIcon />
                </Link>
              </div>
              {/* Вне приглушённой строки: даты — действие, а не часть недоступного варианта */}
              {/* Занято всё — общий блок над списком уже предлагает даты; под каждой строкой
                  повторилась бы та же лента. Выбор даты у строки выбирает и этот номер. */}
              {reason === "busy" && outcome !== "allBusy" && (
                <RoomNearestDates
                  roomId={room.id}
                  onPicked={() => {
                    setSelectedRoomId(room.id);
                    focusList();
                  }}
                  showNote={outcome !== "noneForGuests"}
                  className="mt-2 mb-1 px-1"
                />
              )}
            </div>
          );
        })}
      </div>

      <button
        type="button"
        onClick={() => setShowAll((v) => !v)}
        className="lg:hidden mt-3 text-sm text-accent font-medium"
      >
        {showAll ? "Свернуть список ↑" : "Показать другие номера ↓"}
      </button>

      {/* Каталог сравнивает категории построчно — даты и гостей несём с собой в query. */}
      <Link
        href={withStay("/rooms", { checkIn, checkOut, party })}
        className="hidden lg:inline-flex items-center gap-2 mt-4 text-sm text-accent font-medium hover:brightness-110 transition"
      >
        Сравнить номера
        <span aria-hidden>→</span>
      </Link>
    </div>
  );
}

/** Над списком: проверка идёт / не удалась / настоящая причина, почему выбрать нечего. */
function AvailabilityNotice({ onDatesPicked }: { onDatesPicked: () => void }) {
  const { rooms } = useCatalog();
  const { availability, retryAvailability, checkIn, checkOut, guests, requestDateFocus } = useBooking();
  const outcome = searchOutcome(rooms, { availability, guests, hasDates: Boolean(checkIn && checkOut) });
  const editDates = () => requestDateFocus("section", "dates");
  const editGuests = () => requestDateFocus("section", "guests");

  if (outcome === "group") {
    return (
      <div className="mt-4">
        <GroupStayNotice
          guests={guests}
          capacity={maxRoomCapacity(roomsOnSale(rooms, availability))}
          showHeading={false}
          onChangeGuests={editGuests}
        />
      </div>
    );
  }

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

  if (outcome === "allBusy") {
    return (
      <div className="mt-4">
        <AllBusyNotice checkIn={checkIn} checkOut={checkOut} onEditDates={editDates}>
          <AnyNearestDates onPicked={onDatesPicked} />
        </AllBusyNotice>
      </div>
    );
  }

  if (outcome === "noneForGuests" && checkIn && checkOut) {
    return (
      <div className="mt-4">
        <NoneForGuestsNotice
          checkIn={checkIn}
          checkOut={checkOut}
          guests={guests}
          smallCapacity={freeSmallCapacity(rooms, availability, guests)}
          onEditDates={editDates}
          onEditGuests={editGuests}
        >
          <AnyNearestDates onPicked={onDatesPicked} />
        </NoneForGuestsNotice>
      </div>
    );
  }

  return null;
}
