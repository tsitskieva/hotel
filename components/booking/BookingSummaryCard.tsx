"use client";

import Image from "next/image";
import { useMemo } from "react";
import { siteConfig } from "@/config/site.config";
import { isSvg } from "@/lib/roomPhotos";
import { useCatalog } from "@/components/catalog/CatalogProvider";
import { useBooking } from "@/components/booking/BookingProvider";
import { useBookingTotals } from "@/components/booking/useBookingTotals";
import { useHotelContacts } from "@/components/layout/HotelContactsProvider";
import {
  NBSP,
  adultsWord,
  childrenWord,
  formatDateRange,
  formatPrice,
  lineLabel,
  nightsWord,
  responseTimeLabel,
} from "@/components/booking/formatting";
import { telHref } from "@/lib/hotelContactLinks";
import { RESPONSE_HOURS, computeRequestHold, formatHoldDate, formatHoldTime } from "@/lib/roomHold";

function PhoneIcon() {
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
      <path d="M6.5 4h3l1.5 4-2 1.5a11 11 0 0 0 5.5 5.5l1.5-2 4 1.5v3a2 2 0 0 1-2 2C10.5 19.5 4.5 13.5 4.5 6a2 2 0 0 1 2-2Z" />
    </svg>
  );
}

function ClockIcon() {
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
      <circle cx="12" cy="12" r="8" />
      <path d="M12 8v4l3 2" />
    </svg>
  );
}

function CheckIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      className="w-4 h-4"
      aria-hidden
    >
      <path d="M5 13l4 4L19 7" />
    </svg>
  );
}

function NoCardIcon() {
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
      <rect x="3" y="6" width="18" height="12" rx="2" />
      <path d="M3 10h18" />
      <path d="M5 20 19 4" />
    </svg>
  );
}

type BulletIcon = "call" | "clock" | "check" | "noCard";

const ICONS: Record<BulletIcon, () => React.JSX.Element> = {
  call: PhoneIcon,
  clock: ClockIcon,
  check: CheckIcon,
  noCard: NoCardIcon,
};

interface Props {
  /** success — экран после отправки: заголовок с номером заявки, без блока «Что будет дальше» */
  variant: "contacts" | "success";
  /**
   * Та же раскладка, что уже решает ContactFields/ConfirmationMessage: единственная поверхность
   * с двумя колонками — главная на `lg+`. Фото номера показываем только там: в одну колонку
   * (телефон — в том числе на главной при узком окне, панель каталога, страница номера, где
   * фото и так только что было в галерее) карточка идёт перед кнопкой «Отправить заявку»,
   * и миниатюра там только вытягивает её по высоте.
   */
  wide: boolean;
  /** Номер заявки — только на экране успеха */
  requestId?: number;
  /**
   * Success передаёт `result.total` — подтверждённую сумму, которую записал сервер, а не
   * пересчёт на клиенте. На шаге контактов не передаётся: там показываем живой расчёт.
   */
  totalOverride?: number;
}

export function BookingSummaryCard({ variant, wide, requestId, totalOverride }: Props) {
  const { checkIn, checkOut, nights, adults, children, guests, bookingMode } = useBooking();
  const { services: catalogServices } = useCatalog();
  const { room, lines, total } = useBookingTotals();
  const { phone } = useHotelContacts();

  // «Сейчас» на момент показа карточки — только чтобы подобрать правдивую формулировку
  // (день/ночь обработки), точный срок удержания номера здесь не называется: он вычисляется
  // заново в момент приёма заявки (app/api/bookings/route.ts) и может отличаться на минуты.
  const hold = useMemo(() => computeRequestHold(new Date()), []);

  if (!room || nights <= 0) return null;

  const whatsNext = siteConfig.booking.messages.whatsNext;

  const bullets: { icon: BulletIcon; text: string }[] =
    variant !== "contacts"
      ? []
      : bookingMode === "instant"
        ? [
            { icon: "check", text: whatsNext.instantConfirm },
            { icon: "noCard", text: whatsNext.noOnlinePayment },
          ]
        : [
            {
              icon: "call",
              text: hold.withinResponseTime
                ? whatsNext.callWithin(responseTimeLabel(RESPONSE_HOURS))
                : whatsNext.callFrom(
                    formatHoldDate(hold.replyWindowStart),
                    formatHoldTime(hold.replyWindowStart)
                  ),
            },
            { icon: "clock", text: whatsNext.roomHeld },
            { icon: "noCard", text: whatsNext.noOnlinePayment },
          ];

  // Число и слово одной парой (см. NBSP) — то же правило, что уже применено к строкам
  // разбивки цены (whitespace-nowrap): перенос не должен разрывать «4 ночи» или «1 взрослый».
  const guestsText =
    children > 0
      ? `${adults}${NBSP}${adultsWord(adults)}, ${children}${NBSP}${childrenWord(children)}`
      : `${adults}${NBSP}${adultsWord(adults)}`;

  const { checkIn: checkInPolicy, checkOut: checkOutPolicy } = siteConfig.stayPolicy;
  const [contactHintBefore, contactHintAfter = ""] = siteConfig.booking.messages.contactHint.split(
    "{phone}"
  );

  return (
    <div className="h-full flex flex-col rounded-2xl border border-black/5 bg-accent-soft/40 px-4 py-4 md:px-5 md:py-5">
      <p className="text-xs font-medium uppercase tracking-wide text-accent-deep">
        {variant === "success" && requestId !== undefined ? `Ваша заявка · №${requestId}` : "Ваша заявка"}
      </p>

      <div className="mt-3 flex items-center gap-3">
        {wide && room.photo && (
          <span className="hidden lg:block relative shrink-0 w-16 h-16 rounded-lg overflow-hidden">
            {/* alt пустой намеренно: название номера стоит рядом текстом */}
            <Image src={room.photo} alt="" fill unoptimized={isSvg(room.photo)} sizes="64px" className="object-cover" />
          </span>
        )}
        <div className="min-w-0">
          <p className="font-semibold leading-snug">{room.name}</p>
          <p className="mt-0.5 text-sm opacity-70">
            {checkIn && checkOut ? `${formatDateRange(checkIn, checkOut)} · ` : ""}
            {`${nights}${NBSP}${nightsWord(nights)}`} · {guestsText}
          </p>
        </div>
      </div>

      <dl className="mt-4 space-y-1.5 border-t border-black/10 pt-3.5">
        {lines.map((line) => (
          <div key={line.serviceId ?? "room"} className="flex items-baseline justify-between gap-3 text-sm">
            <dt className="opacity-70 min-w-0">
              {lineLabel(line, { room, services: catalogServices, nights, guests })}
            </dt>
            <dd className="shrink-0 whitespace-nowrap tabular-nums opacity-80">{formatPrice(line.amount)}</dd>
          </div>
        ))}
      </dl>

      <div className="mt-3 pt-3 border-t border-black/10 flex items-baseline justify-between gap-3">
        <span className="text-sm font-medium min-w-0">Предварительная стоимость</span>
        <span className="text-lg font-semibold tabular-nums whitespace-nowrap shrink-0">
          {formatPrice(totalOverride ?? total)}
        </span>
      </div>

      {/* Растёт, только когда карточка растянута на высоту соседней колонки (lg, широкий
          экран): разбивка цены и итог — один сплошной блок без разрыва, свободное место
          собирается здесь, между итогом и нижним блоком (info на успехе / «Что будет
          дальше» на контактах), и прижимает его к низу карточки. Нижнего блока нет —
          спейсер последний ребёнок, и место просто остаётся внизу, под итогом. В одну
          колонку у обёртки нет заданной высоты, растягивать здесь нечего. */}
      <div className="flex-1" />

      {variant === "success" && (checkInPolicy || checkOutPolicy || phone) && (
        <ul className="mt-4 pt-4 border-t border-black/10 space-y-2">
          {checkInPolicy && checkOutPolicy && (
            <li className="flex items-start gap-2.5 text-sm opacity-80">
              <span aria-hidden className="mt-0.5 shrink-0 text-accent">
                <ClockIcon />
              </span>
              <span>
                Заезд {checkInPolicy} · Выезд {checkOutPolicy}
              </span>
            </li>
          )}
          {phone && (
            <li className="flex items-start gap-2.5 text-sm opacity-80">
              <span aria-hidden className="mt-0.5 shrink-0 text-accent">
                <PhoneIcon />
              </span>
              <span>
                {contactHintBefore}
                <a href={telHref(phone)} className="text-accent-deep underline underline-offset-2">
                  {phone}
                </a>
                {contactHintAfter}
              </span>
            </li>
          )}
        </ul>
      )}

      {bullets.length > 0 && (
        <div className="mt-4 pt-4 border-t border-black/10">
          <p className="text-sm font-medium">Что будет дальше</p>
          <ul className="mt-2.5 space-y-2">
            {bullets.map(({ icon, text }, index) => {
              const Icon = ICONS[icon];
              return (
                <li key={index} className="flex items-start gap-2.5 text-sm opacity-80">
                  <span aria-hidden className="mt-0.5 shrink-0 text-accent">
                    <Icon />
                  </span>
                  <span>{text}</span>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
}
