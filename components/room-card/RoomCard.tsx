"use client";

import { useId, type ReactNode } from "react";
import { RoomCardAmenities } from "@/components/room-card/RoomCardAmenities";
import { RoomCardGallery } from "@/components/room-card/RoomCardGallery";
import { roomCardSpecIcons } from "@/components/room-card/RoomCardIcons";
import { RoomCardLink } from "@/components/room-card/RoomCardLink";
import { RoomCardSpecsColumns } from "@/components/room-card/RoomCardSpecsColumns";
import type { RoomCardCapsule } from "@/lib/roomCardSpecs";
import type { ResolvedRoom } from "@/types";

/** Что карточка знает о категории — общее для каталога, «Других номеров» и /booking */
export type RoomCardRoom = Pick<
  ResolvedRoom,
  "id" | "slug" | "name" | "contextLabel" | "description" | "photo" | "photos" | "cardSpecs" | "amenities"
>;

interface Props {
  room: RoomCardRoom;
  /** Страница категории; нет — название и фото не ссылки (страница заявки) */
  href?: string;
  /** Дописать даты и гостей текущей страницы к ссылкам в момент клика (RoomCardLink) */
  carryStay?: boolean;
  /**
   * Капсула, выбранная страницей (`roomCardCapsule`: системная перекрывает капсулу владельца).
   * Не передана — капсула владельца (`contextLabel`); null — капсулы и места под неё нет
   */
  capsule?: RoomCardCapsule | null;
  /** Метка справа от капсулы: «Выбрано», «Вы пришли со страницы этого номера» */
  aside?: ReactNode;
  /** Мест нет — фото приглушается */
  dimmed?: boolean;
  priority?: boolean;
  id?: string;
  /** Рамка: выбор, подсветка */
  className?: string;
  /** Нижняя часть страницы: цена и действия. Интерактивное здесь не открывает страницу номера */
  children?: ReactNode;
  /**
   * Вариант `/booking`: зоны фото / описание и `children` / `side` (цена и кнопка) / `footer` (блок расселения). Раскладку
   * задаёт не карточка, а обёртка списка (`data-view`, app/booking-flow.css): кнопки соседних карточек выравниваются только
   * общей сеткой. Без описания и удобств; характеристики — только значения с иконками; капсула — поверх фото. Остальные
   * страницы не передают `variant` и выглядят как прежде.
   */
  variant?: "default" | "booking";
  side?: ReactNode;
  footer?: ReactNode;
  /**
   * Раскладка характеристик первого уровня в варианте default: `grid` — прежняя (равные колонки
   * по ширине карточки), `compact` — колонки по содержимому с фиксированным промежутком
   * (RoomCardSpecsColumns). Сейчас `compact` передаёт только каталог /rooms.
   */
  specsLayout?: "grid" | "compact";
}

/** Какие характеристики показывает вариант booking: площадь, вместимость, спальные места */
const BOOKING_SPEC_KEYS: readonly string[] = ["area", "capacity", "beds"];

/** Колонки характеристик по их числу (0–4): с 17rem — до двух, с xl — все в ряд */
const specColumns: Record<number, string> = {
  1: "",
  2: "@[17rem]/body:grid-cols-2",
  3: "@[17rem]/body:grid-cols-2 @xl/body:grid-cols-3",
  4: "@[17rem]/body:grid-cols-2 @xl/body:grid-cols-4",
};

const capsuleTone: Record<RoomCardCapsule["tone"], string> = {
  owner: "bg-accent-soft/70 text-accent-deep",
  alert: "bg-accent-deep text-white",
  muted: "bg-black/6 text-foreground/75",
};

/**
 * Единая карточка категории номера. Порядок: фото → капсула → название → описание →
 * характеристики (0–4) → удобства (≤ 2 строки + «Ещё N») → нижняя часть страницы (`children`).
 * Пустые необязательные части не выводятся и места не занимают.
 *
 * Раскладка зависит от ширины самой карточки (container queries), а не экрана: узкая — фото сверху,
 * широкая (одна колонка на десктопе) — фото слева. Поэтому одна карточка работает в 1 и 2 колонках.
 * Ссылки на страницу номера — только название и фото (если `href` задан); кнопки внутри ссылками
 * не обёрнуты.
 */
export function RoomCard({
  room,
  href,
  carryStay = false,
  capsule,
  aside,
  dimmed = false,
  priority = false,
  id,
  className = "border-black/8",
  children,
  variant = "default",
  side,
  footer,
  specsLayout = "grid",
}: Props) {
  const titleId = useId();
  // Нет своих фото — одна заглушка (`photo`); есть — список владельца, первое главное
  const images = room.photos.length > 0 ? room.photos : [{ src: room.photo, alt: null }];
  const ownerCapsule = room.contextLabel.trim();
  const shownCapsule = capsule !== undefined ? capsule : ownerCapsule ? { text: ownerCapsule, tone: "owner" as const } : null;

  if (variant === "booking") {
    const specs = room.cardSpecs.filter((spec) => BOOKING_SPEC_KEYS.includes(spec.key));
    return (
      <article
        id={id}
        aria-labelledby={titleId}
        className={`booking-room-card relative h-full overflow-hidden rounded-[20px] border bg-card transition-colors ${className}`}
      >
        <div className="booking-room-photo">
          <RoomCardGallery
            images={images}
            roomName={room.name}
            href={href}
            carryStay={carryStay}
            dimmed={dimmed}
            priority={priority}
            sizes="(min-width: 1080px) 360px, (min-width: 768px) 50vw, 100vw"
          />
          {capsule && (
            <span className={`pointer-events-none absolute left-3 top-3 z-[1] rounded-full px-3 py-1 text-xs font-medium ${capsuleTone[capsule.tone]}`}>{capsule.text}</span>
          )}
        </div>

        <div className="flex min-w-0 flex-col gap-2.5 p-4 md:p-5">
          <h3 id={titleId} className="break-words text-xl font-semibold leading-tight md:text-[22px]">
            <RoomCardLink href={href} carryStay={carryStay} className={href ? "transition hover:text-accent-deep" : undefined}>
              {room.name}
            </RoomCardLink>
          </h3>
          {specs.length > 0 && (
            <ul className="flex flex-wrap gap-x-4 gap-y-1.5">
              {specs.map((spec) => {
                const Icon = roomCardSpecIcons[spec.key];
                return (
                  <li key={spec.key} className="flex min-w-0 items-center gap-1.5 text-sm">
                    <Icon aria-hidden className="h-[18px] w-[18px] shrink-0 text-accent" />
                    <span className="min-w-0 break-words">{spec.value}</span>
                  </li>
                );
              })}
            </ul>
          )}
          {children && <div className="mt-auto flex flex-col items-start gap-2.5 pt-1">{children}</div>}
        </div>

        {side && <div className="booking-room-side flex min-w-0 flex-col gap-3 p-4 md:p-5">{side}</div>}
        {footer && <div className="booking-room-footer min-w-0">{footer}</div>}
      </article>
    );
  }

  return (
    <article
      id={id}
      aria-labelledby={titleId}
      className={`@container relative overflow-hidden rounded-2xl border bg-card transition-colors ${className}`}
    >
      {/* Узкая раскладка (фото сверху): лишнюю высоту, когда карточку растягивает сосед по ряду сетки каталога, забирает текстовая
          часть, а не поровну два ряда — иначе под фото появляется пустая полоса. Без растяжения ряды по содержимому, как прежде */}
      <div className="grid h-full grid-cols-1 grid-rows-[auto_1fr] @3xl:min-h-[360px] @3xl:grid-cols-[minmax(0,44fr)_minmax(0,56fr)] @3xl:grid-rows-none">
        <div className="relative aspect-[3/2] overflow-hidden bg-accent-soft/30 @3xl:aspect-auto">
          <RoomCardGallery images={images} roomName={room.name} href={href} carryStay={carryStay} dimmed={dimmed} priority={priority} />
        </div>

        <div className="@container/body flex min-w-0 flex-col gap-4 p-5 @lg:p-6 @3xl:p-7">
          <div className="flex flex-col gap-2">
            {(shownCapsule || aside) && (
              <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2">
                {shownCapsule ? (
                  <span className={`inline-block rounded-full px-3 py-1 text-xs font-medium ${capsuleTone[shownCapsule.tone]}`}>
                    {shownCapsule.text}
                  </span>
                ) : (
                  <span />
                )}
                {aside}
              </div>
            )}
            <h3 id={titleId} className="text-2xl font-semibold leading-tight">
              <RoomCardLink href={href} carryStay={carryStay} className={href ? "transition hover:text-accent-deep" : undefined}>
                {room.name}
              </RoomCardLink>
            </h3>
            {room.description && <p className="text-sm leading-snug text-foreground/70">{room.description}</p>}
          </div>

          {room.cardSpecs.length > 0 && specsLayout === "compact" && <RoomCardSpecsColumns specs={room.cardSpecs} />}

          {room.cardSpecs.length > 0 && specsLayout === "grid" && (
            /* Совсем узкая карточка (телефон 320 px) — в столбик: в две колонки слова рвались бы.
               Колонок не больше, чем характеристик: пустых мест под отсутствующие не резервируем */
            <ul className={`grid grid-cols-1 gap-x-4 gap-y-3 ${specColumns[room.cardSpecs.length] ?? specColumns[4]}`}>
              {room.cardSpecs.map((spec) => {
                const Icon = roomCardSpecIcons[spec.key];
                return (
                  <li key={spec.key} className="flex min-w-0 items-start gap-2">
                    <Icon aria-hidden className="mt-0.5 h-[18px] w-[18px] shrink-0 text-accent" />
                    <span className="min-w-0">
                      {/* Перенос по словам, без слогов («рас-кладной»); break-words — только для слова шире колонки */}
                      <span className="block break-words text-sm font-medium leading-snug">{spec.value}</span>
                      <span className="block text-xs text-foreground/60">{spec.label}</span>
                    </span>
                  </li>
                );
              })}
            </ul>
          )}

          <RoomCardAmenities items={room.amenities} roomName={room.name} />

          {children && <div className="mt-auto pt-1">{children}</div>}
        </div>
      </div>
    </article>
  );
}
