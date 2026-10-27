"use client";

import Link from "next/link";
import { siteConfig } from "@/config/site.config";
import { Button } from "@/components/ui/Button";
import { calculateRoomTotal } from "@/lib/pricing";
import { formatPrice, nightsLabel } from "@/components/booking/formatting";
import { CheckIcon, PlusIcon } from "@/components/rooms-catalog/CatalogIcons";
import { RoomCard } from "@/components/room-card/RoomCard";
import type { ResolvedRoom } from "@/types";

interface Props {
  room: ResolvedRoom;
  /** Категория в подборке каталога (components/rooms-catalog/useRoomsShortlist.ts) */
  shortlisted: boolean;
  onToggleShortlist: () => void;
  /** Ссылка на страницу номера с сохранёнными датами и гостями */
  href: string;
  /** Ночей в выбранных датах; 0 — дат нет */
  nights: number;
  /** Первая карточка списка — LCP страницы */
  priority?: boolean;
}

/**
 * Карточка каталога /rooms: общее ядро RoomCard (фото, капсула, название, описание,
 * характеристики, удобства) и нижняя часть каталога — цена и действия. Состояния доступности
 * у карточки нет: даты меняют только цену (стоимость периода), наличие проверяет /booking.
 *
 * Своей кнопки бронирования у карточки нет (задача 11): единственное действие — переключатель
 * подборки, а в /booking ведут общая форма сверху и панель подборки снизу. Подборка от дат
 * не зависит.
 */
export function RoomCatalogCard({
  room,
  shortlisted,
  onToggleShortlist,
  href,
  nights,
  priority = false,
}: Props) {
  const hasStay = nights > 0;
  const stayTotal = hasStay
    ? calculateRoomTotal({ pricePerNight: room.pricePerNight, nights })
    : 0;

  const shortlistTexts = siteConfig.roomsPage.shortlist;
  const priceNote = siteConfig.booking.priceNote;

  return (
    <RoomCard
      room={room}
      href={href}
      priority={priority}
      specsLayout="compact"
      className={shortlisted ? "border-accent/60" : "border-black/8"}
    >
      {/* Три раскладки по ширине самой нижней части, а не по длине цены — выбор дат раскладку не
          меняет: узкая — столбик (цена, кнопка во всю ширину, ссылка); с 24rem — цена слева, кнопка
          справа, ссылка строкой ниже; с 37rem — одна строка: ссылка слева, цена и кнопка справа.
          37rem — ссылка, итог из семи цифр «за 14 ночей» и «В подборке» с зазорами */}
      <div className="@container/actions">
        <div className="flex flex-col gap-4 @[37rem]/actions:flex-row @[37rem]/actions:items-end @[37rem]/actions:justify-between @[37rem]/actions:gap-6">
          <Link
            href={href}
            className="order-2 self-start whitespace-nowrap @[37rem]/actions:order-1 @[37rem]/actions:self-auto text-sm opacity-70 hover:opacity-100 hover:text-accent transition"
          >
            Подробнее о номере →
          </Link>

          <div className="order-1 flex flex-col gap-3 @sm/actions:flex-row @sm/actions:items-end @sm/actions:justify-between @sm/actions:gap-5 @[37rem]/actions:order-2">
            <div className="min-w-0 @[37rem]/actions:text-right">
              {hasStay ? (
                /* Даты известны — на первом месте итог за поездку: гостю важна полная
                   сумма, а не абстрактная цена за ночь. «за N ночей» — в той же строке по базовой
                   линии суммы; не помещается — переносится целиком, а не одним словом. */
                <>
                  <p className="flex flex-wrap items-baseline gap-x-1.5 leading-none @[37rem]/actions:justify-end">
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
            </div>

            <Button
              variant="outline"
              aria-pressed={shortlisted}
              title={shortlisted ? shortlistTexts.removeHint : undefined}
              onClick={onToggleShortlist}
              // Выбранное — заливка, рамка и галочка; подпись основным цветом: акцентом мелкий текст не красим
              // (контраст). При наведении темнеет рамка, а заливка не светлеет до вида невыбранной
              className={`w-full @sm/actions:w-auto shrink-0 ${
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
          </div>
        </div>
      </div>
    </RoomCard>
  );
}
