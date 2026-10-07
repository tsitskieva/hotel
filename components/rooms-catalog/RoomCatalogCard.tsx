"use client";

import Link from "next/link";
import { siteConfig } from "@/config/site.config";
import { Button } from "@/components/ui/Button";
import { calculateTotal } from "@/lib/pricing";
import {
  formatDateRange,
  formatPrice,
  guestsGenitiveLabel,
  nightsLabel,
} from "@/components/booking/formatting";
import { CheckIcon, PlusIcon } from "@/components/rooms-catalog/CatalogIcons";
import { RoomCard } from "@/components/room-card/RoomCard";
import { RoomNearestDates } from "@/components/booking/NearestDates";
import type { RoomCatalogStatus } from "@/components/rooms-catalog/catalogFilters";
import type { ResolvedRoom } from "@/types";

interface Props {
  room: ResolvedRoom;
  status: RoomCatalogStatus;
  /** Категория в подборке каталога (components/rooms-catalog/useRoomsShortlist.ts) */
  shortlisted: boolean;
  onToggleShortlist: () => void;
  /** Ссылка на страницу номера с сохранёнными датами и гостями */
  href: string;
  nights: number;
  guests: number;
  checkIn: string | null;
  checkOut: string | null;
  /** Выбраны предложенные даты этой категории: даты уже сменены */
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
 *
 * Своей кнопки бронирования у карточки нет (задача 11): единственное действие — переключатель
 * подборки, а в /booking ведут общая форма сверху и панель подборки снизу. Подборка от дат
 * не зависит: занятую на эти даты категорию тоже можно отметить — даты ещё поменяются.
 */
export function RoomCatalogCard({
  room,
  status,
  shortlisted,
  onToggleShortlist,
  href,
  nights,
  guests,
  checkIn,
  checkOut,
  onDatesPicked,
  nearestNoteShown = false,
  priority = false,
}: Props) {
  const statusTexts = siteConfig.booking.unavailable.roomStatus;

  const hasStay = nights > 0 && Boolean(checkIn && checkOut);
  const stayTotal = hasStay
    ? calculateTotal({ pricePerNight: room.pricePerNight, nights, guests, services: [] })
    : 0;

  const shortlistTexts = siteConfig.roomsPage.shortlist;
  // Снятой на глазах гостя категории нечего добавлять; уже отмеченную можно убрать
  const canToggle = status !== "withdrawn" || shortlisted;
  const priceNote = siteConfig.booking.priceNote;

  return (
    <RoomCard
      room={room}
      href={href}
      priority={priority}
      dimmed={status === "busy" || status === "withdrawn"}
      className={shortlisted ? "border-accent/60" : "border-black/8"}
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
                 сумма, а не абстрактная цена за ночь. «за N ночей» — в той же строке по базовой
                 линии суммы; не помещается — переносится целиком, а не одним словом. */
              <>
                <p className="flex flex-wrap items-baseline justify-end gap-x-1.5 leading-none">
                  <span className="text-2xl font-semibold tabular-nums">{formatPrice(stayTotal)}</span>
                  <span className="whitespace-nowrap text-sm font-normal opacity-65">
                    за {nightsLabel(nights)}
                  </span>
                </p>
                <p className="mt-1.5 text-xs opacity-55">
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

          {canToggle && (
            <Button
              variant="outline"
              aria-pressed={shortlisted}
              title={shortlisted ? shortlistTexts.removeHint : undefined}
              onClick={onToggleShortlist}
              // Выбранное — заливка, рамка и галочка; подпись основным цветом: акцентом мелкий текст не красим
              // (контраст). При наведении темнеет рамка, а заливка не светлеет до вида невыбранной
              className={`w-full @sm:w-auto shrink-0 ${
                shortlisted ? "border-accent bg-accent-soft text-foreground hover:border-accent-deep hover:bg-accent-soft" : ""
              }`}
            >
              {shortlisted ? (
                <CheckIcon className="h-4 w-4 shrink-0 text-accent-deep" />
              ) : (
                <PlusIcon className="h-4 w-4 shrink-0" />
              )}
              <span>
                {shortlisted ? shortlistTexts.added : shortlistTexts.add}
                <span className="sr-only"> «{room.name}»</span>
              </span>
            </Button>
          )}
        </div>
      </div>
    </RoomCard>
  );
}
