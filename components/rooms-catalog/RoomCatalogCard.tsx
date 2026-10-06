"use client";

import Link from "next/link";
import { siteConfig } from "@/config/site.config";
import { Button } from "@/components/ui/Button";
import { calculateTotal } from "@/lib/pricing";
import {
  formatDateRange,
  formatPrice,
  guestsGenitiveLabel,
  nightsWord,
} from "@/components/booking/formatting";
import { CheckIcon } from "@/components/rooms-catalog/CatalogIcons";
import { RoomCard } from "@/components/room-card/RoomCard";
import { RoomNearestDates } from "@/components/booking/NearestDates";
import { isSelectable, type RoomCatalogStatus } from "@/components/rooms-catalog/catalogFilters";
import type { ResolvedRoom } from "@/types";

interface Props {
  room: ResolvedRoom;
  status: RoomCatalogStatus;
  selected: boolean;
  /** Ссылка на страницу номера с сохранёнными датами и гостями */
  href: string;
  nights: number;
  guests: number;
  checkIn: string | null;
  checkOut: string | null;
  onSelect: () => void;
  /** Возврат к поисковой панели с открытым календарём: «Проверить даты», «Изменить даты» */
  onEditDates: () => void;
  /** «Изменить гостей» — к поисковой панели с открытым выбором гостей, не к календарю */
  onEditGuests: () => void;
  /** Выбраны предложенные даты этой категории: даты уже сменены, дальше — выбрать и её */
  onDatesPicked: () => void;
  /** Оговорка «даты предварительные» уже стоит в общем сообщении над списком */
  nearestNoteShown?: boolean;
  /** Первая карточка списка — LCP страницы */
  priority?: boolean;
}

/**
 * Карточка каталога /rooms: общее ядро RoomCard (фото, капсула, название, описание,
 * характеристики, удобства) и нижняя часть каталога — состояние доступности, цена и действия.
 * У занятой категории над ценой — ближайшие свободные даты.
 */
export function RoomCatalogCard({
  room,
  status,
  selected,
  href,
  nights,
  guests,
  checkIn,
  checkOut,
  onSelect,
  onEditDates,
  onEditGuests,
  onDatesPicked,
  nearestNoteShown = false,
  priority = false,
}: Props) {
  const statusTexts = siteConfig.booking.unavailable.roomStatus;

  const hasStay = nights > 0 && Boolean(checkIn && checkOut);
  const stayTotal = hasStay
    ? calculateTotal({ pricePerNight: room.pricePerNight, nights, guests, services: [] })
    : 0;

  const selectable = isSelectable(status);
  const priceNote = siteConfig.booking.priceNote;

  return (
    <RoomCard
      room={room}
      href={href}
      priority={priority}
      dimmed={status === "busy" || status === "withdrawn"}
      className={selected ? "border-accent shadow-sm" : "border-black/8"}
      aside={
        selected && (
          <span className="inline-flex shrink-0 items-center gap-1.5 text-sm font-medium text-accent-deep">
            <CheckIcon className="h-4 w-4" />
            Выбрано
          </span>
        )
      }
    >
      {/* Занятой категории важнее ближайшие свободные даты */}
      {status === "busy" && (
        <RoomNearestDates roomId={room.id} onPicked={onDatesPicked} showNote={!nearestNoteShown} className="mb-4" />
      )}

      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-4">
        <Link
          href={href}
          className="order-2 @lg:order-1 text-sm opacity-70 hover:opacity-100 hover:text-accent transition"
        >
          Подробнее о номере →
        </Link>

        <div className="order-1 @lg:order-2 ml-auto flex flex-wrap items-end justify-end gap-x-5 gap-y-3">
          <div className="text-right">
            {status === "busy" ? (
              <>
                <p className="text-base font-semibold opacity-70">Нет свободных номеров</p>
                {checkIn && checkOut && (
                  <p className="mt-0.5 text-xs opacity-55">
                    на {formatDateRange(checkIn, checkOut)}
                  </p>
                )}
              </>
            ) : status === "withdrawn" ? (
              <p className="text-base font-semibold opacity-70">{statusTexts.withdrawn}</p>
            ) : status === "capacity" ? (
              <>
                <p className="text-base font-semibold opacity-70">
                  {statusTexts.capacity({ guestsLabel: guestsGenitiveLabel(room.capacity) })}
                </p>
                <p className="mt-0.5 text-xs opacity-55">
                  от {formatPrice(room.pricePerNight)} / ночь
                </p>
              </>
            ) : hasStay ? (
              /* Даты известны — на первом месте итог за поездку: гостю важна полная
                 сумма, а не абстрактная цена за ночь. */
              <>
                <p className="text-2xl font-semibold tabular-nums leading-none">
                  {formatPrice(stayTotal)}
                </p>
                <p className="mt-1 text-xs opacity-65">
                  за {nights} {nightsWord(nights)}
                </p>
                <p className="mt-0.5 text-xs opacity-55">
                  {formatPrice(room.pricePerNight)} / ночь
                </p>
              </>
            ) : (
              <p className="text-xl font-semibold whitespace-nowrap">
                от {formatPrice(room.pricePerNight)}
                <span className="text-sm font-normal opacity-60"> /ночь</span>
              </p>
            )}

            {priceNote && <p className="mt-0.5 text-xs opacity-55">{priceNote}</p>}

            {status === "unchecked" && (
              <p className="mt-1 text-xs opacity-55">Доступность не проверена</p>
            )}
          </div>

          {status === "checking" ? (
            <Button disabled className="w-full @sm:w-auto shrink-0 cursor-wait">
              Проверяем…
            </Button>
          ) : selectable ? (
            <Button onClick={onSelect} className="w-full @sm:w-auto shrink-0">
              Выбрать номер
            </Button>
          ) : status === "withdrawn" ? null : (
            <Button
              onClick={status === "capacity" ? onEditGuests : onEditDates}
              variant={status === "idle" ? "accent" : "outline"}
              className="w-full @sm:w-auto shrink-0"
            >
              {status === "idle"
                ? siteConfig.booking.cta.checkDates
                : status === "busy"
                  ? siteConfig.booking.cta.changeDates
                  : siteConfig.booking.cta.changeGuests}
            </Button>
          )}
        </div>
      </div>
    </RoomCard>
  );
}
