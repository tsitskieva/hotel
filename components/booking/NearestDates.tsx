"use client";

import { siteConfig } from "@/config/site.config";
import { useBooking } from "@/components/booking/BookingProvider";
import { HotelContactText, useHotelContact } from "@/components/booking/HotelContactText";
import { daysLabel, formatDateRange, formatPrice, nightsLabel } from "@/components/booking/formatting";

/**
 * Ближайшие свободные даты той же длины (задача 16, этап 2). Ищет сервер той же проверкой, что
 * заявку при отправке; здесь только показ и действие «выбрать эти даты», которое меняет даты во
 * всей форме — и все категории проверяются заново.
 *
 * `onPicked` — куда перевести фокус: кнопка исчезает вместе с причиной, и фокус иначе ушёл бы
 * в начало страницы.
 */

const texts = () => siteConfig.booking.unavailable.nearest;

function Preliminary() {
  return <p className="mt-1.5 text-xs text-foreground/70">{texts().preliminary}</p>;
}

/** В окне поиска ничего нет — сказать об этом и дать связаться с отелем */
function NoneInWindow({ nights }: { nights: number }) {
  const contact = useHotelContact();
  return (
    <p className="text-sm text-foreground/80">
      {texts().noneInWindow({
        daysLabel: daysLabel(siteConfig.booking.nearestDates.searchDays),
        nightsLabel: nightsLabel(nights),
      })}{" "}
      {contact && (
        <HotelContactText text={contact.kind === "phone" ? texts().contactPhone : texts().contactEmail} contact={contact} />
      )}
    </p>
  );
}

/** Варианты для одной занятой категории — карточка, строка списка, блок причины, календарь */
export function RoomNearestDates({
  roomId,
  title = "room",
  onPick,
  onPicked,
  showNote = true,
  className = "",
}: {
  roomId: string;
  /** room — «Ближайшие свободные даты на …», calendar — «Свободно на …» */
  title?: "room" | "calendar";
  /** Своё действие вместо смены дат в форме (календарь закрывается сам) */
  onPick?: (checkIn: string, checkOut: string) => void;
  onPicked?: () => void;
  /**
   * «Даты свободны предварительно…». Когда над списком уже стоит общее сообщение с той же
   * оговоркой («всё занято»), карточки её не повторяют.
   */
  showNote?: boolean;
  className?: string;
}) {
  const { nearest, nights, pickDates } = useBooking();

  if (nearest.status === "loading") {
    return (
      <p className={`text-sm text-foreground/70 ${className}`} role="status">
        {texts().searching}
      </p>
    );
  }
  const options = nearest.status === "ready" ? nearest.byRoom[roomId] : undefined;
  if (!options) return null;

  if (options.length === 0) {
    return (
      <div className={className}>
        <NoneInWindow nights={nights} />
      </div>
    );
  }

  const heading =
    title === "calendar"
      ? texts().calendarTitle({ nightsLabel: nightsLabel(nights) })
      : texts().roomTitle({ nightsLabel: nightsLabel(nights) });

  return (
    <div className={className}>
      <p className="text-sm text-foreground/80">{heading}</p>
      <ul className="mt-2 flex flex-wrap gap-2">
        {options.map((option) => {
          const datesLabel = formatDateRange(option.checkIn, option.checkOut);
          return (
            <li key={option.checkIn}>
              {/* Чип, а не Button: варианты встают на место чипов особенностей в карточке каталога
                  и не должны менять её высоту; вид — как у фильтров каталога (FilterChip) */}
              <button
                type="button"
                aria-label={texts().pickLabel({ datesLabel })}
                onClick={() => {
                  if (onPick) onPick(option.checkIn, option.checkOut);
                  else pickDates(option.checkIn, option.checkOut);
                  onPicked?.();
                }}
                className="rounded-full border border-accent/40 bg-card px-3.5 py-1.5 text-sm font-medium text-accent-deep
                  hover:bg-accent-soft/60 focus-visible:outline-2 focus-visible:outline-offset-2
                  focus-visible:outline-accent transition"
              >
                {datesLabel}
              </button>
            </li>
          );
        })}
      </ul>
      {showNote && <Preliminary />}
    </div>
  );
}

/** Занято всё: даты, когда свободна хотя бы одна подходящая категория, с ценой «от» */
export function AnyNearestDates({ onPicked, className = "" }: { onPicked?: () => void; className?: string }) {
  const { nearest, nights, pickDates } = useBooking();

  if (nearest.status === "loading") {
    return (
      <p className={`text-sm text-foreground/70 ${className}`} role="status">
        {texts().searching}
      </p>
    );
  }
  const options = nearest.status === "ready" ? nearest.anyRoom : null;
  if (!options) return null;

  if (options.length === 0) {
    return (
      <div className={className}>
        <NoneInWindow nights={nights} />
      </div>
    );
  }

  return (
    <div className={className}>
      <p className="text-sm font-medium">{texts().anyTitle({ nightsLabel: nightsLabel(nights) })}</p>
      <ul className="mt-2 flex flex-col gap-2 max-w-[560px]">
        {options.map((option) => {
          const datesLabel = formatDateRange(option.checkIn, option.checkOut);
          return (
            <li key={option.checkIn}>
              {/* Подпись видимая целиком — даты и цена; отдельная aria-label спрятала бы цену */}
              <button
                type="button"
                onClick={() => {
                  pickDates(option.checkIn, option.checkOut);
                  onPicked?.();
                }}
                className="w-full rounded-lg border border-black/10 bg-card px-3.5 py-2.5 text-left text-sm
                  hover:border-accent/40 focus-visible:outline-2 focus-visible:outline-offset-2
                  focus-visible:outline-accent transition"
              >
                {texts().anyOption({
                  datesLabel,
                  priceLabel: formatPrice(option.fromTotal),
                  nightsLabel: nightsLabel(nights),
                })}
                <span aria-hidden className="float-right text-foreground/60">
                  →
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      <Preliminary />
    </div>
  );
}
