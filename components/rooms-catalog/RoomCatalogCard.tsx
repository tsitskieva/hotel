"use client";

import Link from "next/link";
import { siteConfig } from "@/config/site.config";
import { Button } from "@/components/ui/Button";
import { calculateTotal } from "@/lib/pricing";
import {
  formatDateRange,
  formatPrice,
  guestsGenitive,
  guestsGenitiveLabel,
  nightsWord,
} from "@/components/booking/formatting";
import { AreaIcon, BedIcon, CapacityIcon, SignatureIcon } from "@/components/rooms/RoomIcons";
import { bedValueForDisplay } from "@/components/rooms/formatting";
import { CheckIcon } from "@/components/rooms-catalog/CatalogIcons";
import { RoomCardPhotos } from "@/components/rooms-catalog/RoomCardPhotos";
import { RoomNearestDates } from "@/components/booking/NearestDates";
import { isSelectable, type RoomCatalogStatus } from "@/components/rooms-catalog/catalogFilters";
import type { Room } from "@/types";

interface Props {
  room: Room;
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

function Spec({
  icon,
  value,
  label,
}: {
  icon: React.ReactNode;
  value: string;
  label: string;
}) {
  return (
    <div className="flex items-center gap-2 min-w-0">
      <span className="text-accent shrink-0">{icon}</span>
      <span className="min-w-0">
        <span className="block text-sm font-medium truncate">{value}</span>
        <span className="block text-xs opacity-60 truncate">{label}</span>
      </span>
    </div>
  );
}

/**
 * Крупная горизонтальная карточка каталога. Все категории имеют одинаковую структуру и высоту:
 * это страница сравнения, здесь важна предсказуемость, а не витринная асимметрия главной.
 * Горизонтальная раскладка включается с lg — на планшете колонка с текстом становится слишком
 * узкой для строки из четырёх характеристик.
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
  const images = [room.photo, ...room.gallery];
  const iconClassName = "w-[18px] h-[18px]";

  const hasStay = nights > 0 && Boolean(checkIn && checkOut);
  const stayTotal = hasStay
    ? calculateTotal({ pricePerNight: room.pricePerNight, nights, guests, services: [] })
    : 0;

  const selectable = isSelectable(status);
  const priceNote = siteConfig.booking.priceNote;

  return (
    <article
      className={`relative overflow-hidden rounded-2xl bg-card border transition-colors ${
        selected ? "border-accent shadow-sm" : "border-black/8"
      }`}
    >
      {/* Минимальная, а не фиксированная высота: на 1024 px текстовая колонка не помещалась в
          360 px, и цена с кнопкой «Выбрать номер» обрезались; у занятой категории на месте чипов
          особенностей — ближайшие свободные даты, они выше. Карточки не ниже 360 px, но ничего
          не срезается. */}
      <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,44fr)_minmax(0,56fr)] lg:min-h-[360px]">
        <div className="relative aspect-[4/3] lg:aspect-auto lg:h-full">
          <RoomCardPhotos
            images={images}
            roomName={room.name}
            href={href}
            dimmed={status === "busy" || status === "withdrawn"}
            priority={priority}
          />
        </div>

        <div className="flex flex-col p-5 lg:p-7 min-w-0">
          <div className="flex items-start justify-between gap-3">
            {/* Пустой ярлык (категория из админки) — пустое место, чтобы «Выбрано» осталось справа */}
            {room.contextLabel ? (
              <span className="inline-block rounded-full bg-accent-soft/70 px-3 py-1 text-[11px] font-medium uppercase tracking-wide text-accent">
                {room.contextLabel}
              </span>
            ) : (
              <span />
            )}

            {selected && (
              <span className="shrink-0 inline-flex items-center gap-1.5 text-sm font-medium text-accent">
                <CheckIcon className="w-4 h-4" />
                Выбрано
              </span>
            )}
          </div>

          <h3 className="mt-3 text-2xl font-semibold leading-tight">
            <Link href={href} className="hover:text-accent transition">
              {room.name}
            </Link>
          </h3>

          {room.tagline && <p className="mt-2 text-sm opacity-70 leading-snug">{room.tagline}</p>}

          <div className="mt-4 grid grid-cols-2 sm:grid-cols-4 gap-x-4 gap-y-3">
            <Spec
              icon={<AreaIcon className={iconClassName} />}
              value={`${room.area} м²`}
              label="Площадь"
            />
            <Spec
              icon={<CapacityIcon className={iconClassName} />}
              value={`До ${room.capacity} ${guestsGenitive(room.capacity)}`}
              label="Вместимость"
            />
            <Spec
              icon={<BedIcon className={iconClassName} />}
              value={bedValueForDisplay(room.layoutDetail)}
              label={room.layoutLabel}
            />
            {room.signature.value && (
              <Spec
                icon={<SignatureIcon className={iconClassName} />}
                value={room.signature.value}
                label={room.signature.label}
              />
            )}
          </div>

          {/* Занятой категории важнее ближайшие свободные даты, чем её особенности: они встают
              на место чипов, и высота карточки остаётся прежней */}
          {status === "busy" ? (
            <RoomNearestDates
              roomId={room.id}
              onPicked={onDatesPicked}
              showNote={!nearestNoteShown}
              className="mt-4"
            />
          ) : room.keyFeatures.length > 0 ? (
            <ul className="mt-4 flex flex-wrap gap-2">
              {room.keyFeatures.map((feature) => (
                <li
                  key={feature}
                  className="inline-flex items-center gap-1.5 rounded-full border border-black/10 px-3 py-1 text-xs"
                >
                  <CheckIcon className="w-3 h-3 text-accent shrink-0" />
                  {feature}
                </li>
              ))}
            </ul>
          ) : null}

          <div className="mt-auto pt-5 flex flex-wrap items-end justify-between gap-x-6 gap-y-4">
            <Link
              href={href}
              className="order-2 lg:order-1 text-sm opacity-70 hover:opacity-100 hover:text-accent transition"
            >
              Подробнее о номере →
            </Link>

            <div className="order-1 lg:order-2 ml-auto flex flex-wrap items-end justify-end gap-x-5 gap-y-3">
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
                <Button disabled className="w-full sm:w-auto shrink-0 cursor-wait">
                  Проверяем…
                </Button>
              ) : selectable ? (
                <Button onClick={onSelect} className="w-full sm:w-auto shrink-0">
                  Выбрать номер
                </Button>
              ) : status === "withdrawn" ? null : (
                <Button
                  onClick={status === "capacity" ? onEditGuests : onEditDates}
                  variant={status === "idle" ? "accent" : "outline"}
                  className="w-full sm:w-auto shrink-0"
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
        </div>
      </div>
    </article>
  );
}
