"use client";

import Link from "next/link";
import { siteConfig } from "@/config/site.config";
import { Button } from "@/components/ui/Button";
import { useCatalog } from "@/components/catalog/CatalogProvider";
import { useBooking } from "@/components/booking/BookingProvider";
import { withStay } from "@/components/booking/stayParams";
import {
  formatDateRange,
  formatPrice,
  guestsGenitiveLabel,
  nightsLabel,
} from "@/components/booking/formatting";
import { freeAlternatives, type RoomBlockReason } from "@/components/booking/roomReasons";
import { RoomNearestDates } from "@/components/booking/NearestDates";
import type { ResolvedRoom } from "@/types";

/** Сколько свободных категорий показывать списком; остальные — ссылкой в каталог */
const ALTERNATIVES_SHOWN = 3;

/**
 * Выбранный номер взять нельзя — вместо серой кнопки без слов: причина и следующий шаг.
 * Страница номера, выдвижная панель каталога и форма на главной.
 *
 * mode:
 *  link   — страница номера: свободная категория открывается своей страницей с теми же датами;
 *  switch — панель и главная: категория меняется на месте, без перехода.
 */
export function RoomUnavailablePanel({
  room,
  reason,
  mode,
  onChangeDates,
  onChangeGuests,
  onDatesPicked,
  onSwitched,
}: {
  room: ResolvedRoom;
  reason: RoomBlockReason;
  mode: "link" | "switch";
  onChangeDates: () => void;
  onChangeGuests: () => void;
  /** Выбраны предложенные даты — блок исчезнет, фокус переводит вызывающая сторона */
  onDatesPicked?: () => void;
  /** В режиме switch категория сменилась на месте — то же самое */
  onSwitched?: (room: ResolvedRoom) => void;
}) {
  const { rooms } = useCatalog();
  const { checkIn, checkOut, nights, guests, adults, children, availability, setSelectedRoomId } = useBooking();
  const texts = siteConfig.booking.unavailable.room;
  const stay = { checkIn, checkOut, adults, children };

  const { shown, total } = freeAlternatives(rooms, room, {
    availability,
    guests,
    nights,
    limit: ALTERNATIVES_SHOWN,
  });
  const listReady = availability.status === "ready" && nights > 0;

  const heading =
    reason === "busy"
      ? texts.busyHeading
      : reason === "capacity"
        ? texts.capacityHeading({ guestsLabel: guestsGenitiveLabel(room.capacity) })
        : texts.withdrawnHeading;

  const lead =
    reason === "busy" && checkIn && checkOut
      ? texts.busyText({ datesLabel: formatDateRange(checkIn, checkOut), roomName: room.name })
      : reason === "withdrawn"
        ? texts.withdrawnText
        : null;

  const listTitle = reason === "capacity" ? texts.freeForGuests({ guestsLabel: guestsGenitiveLabel(guests) }) : texts.freeOnDates;
  const emptyText =
    reason === "capacity" ? texts.noneForGuests({ guestsLabel: guestsGenitiveLabel(guests) }) : texts.noneFree;

  return (
    <div className="rounded-xl border border-black/10 bg-accent-soft/40 px-4 py-4" role="status">
      <p className="font-semibold leading-snug">{heading}</p>
      {lead && <p className="mt-1 text-sm text-foreground/80">{lead}</p>}

      {/* Сначала — этот же номер в другие даты: гость выбирал именно его */}
      {reason === "busy" && <RoomNearestDates roomId={room.id} onPicked={onDatesPicked} className="mt-3" />}

      {listReady && (
        <div className="mt-3">
          {shown.length > 0 ? (
            <>
              <p className="text-sm text-foreground/80">{listTitle}</p>
              <ul className="mt-2 flex flex-col gap-2">
                {shown.map(({ room: option, stayTotal }) => {
                  const price = texts.optionPrice({
                    priceLabel: formatPrice(stayTotal),
                    nightsLabel: nightsLabel(nights),
                  });
                  return (
                    <li key={option.id}>
                      {mode === "link" ? (
                        <Link
                          href={withStay(`/rooms/${option.slug}`, stay)}
                          className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 rounded-lg bg-card
                            px-3 py-2.5 text-sm border border-black/8 hover:border-accent/40 transition"
                        >
                          {/* В узкой колонке цена уходит под название, а не выталкивает стрелку за край */}
                          <span className="font-medium">{option.name}</span>
                          <span className="text-foreground/75 whitespace-nowrap">
                            {price} <span aria-hidden>→</span>
                          </span>
                        </Link>
                      ) : (
                        <div className="flex items-center justify-between gap-3 rounded-lg bg-card px-3 py-2 text-sm border border-black/8">
                          <span className="min-w-0">
                            <span className="block font-medium">{option.name}</span>
                            <span className="block text-foreground/75">{price}</span>
                          </span>
                          <Button
                            size="sm"
                            variant="outline"
                            className="shrink-0"
                            onClick={() => {
                              setSelectedRoomId(option.id);
                              onSwitched?.(option);
                            }}
                            aria-label={`${texts.optionChoose}: ${option.name}`}
                          >
                            {texts.optionChoose}
                          </Button>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
              {total > shown.length && (
                <Link
                  href={withStay("/rooms", stay)}
                  className="mt-2 inline-block text-sm font-medium text-accent-deep underline underline-offset-2"
                >
                  {texts.allFreeLink}
                </Link>
              )}
            </>
          ) : (
            <p className="text-sm text-foreground/80">{emptyText}</p>
          )}
        </div>
      )}

      {/* Дат нет — сравнить свободные не с чем, но выход остаётся: весь каталог */}
      {reason === "withdrawn" && !listReady && (
        <Link
          href={withStay("/rooms", stay)}
          className="mt-2 inline-block text-sm font-medium text-accent-deep underline underline-offset-2"
        >
          {siteConfig.notFound.room.roomsAction}
        </Link>
      )}

      {reason !== "withdrawn" && (
        <div className="mt-3">
          <Button
            size="sm"
            variant="outline"
            onClick={reason === "capacity" ? onChangeGuests : onChangeDates}
          >
            {reason === "capacity" ? siteConfig.booking.cta.changeGuests : siteConfig.booking.cta.changeDates}
          </Button>
        </div>
      )}
    </div>
  );
}
