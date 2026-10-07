import { formatDateRange, guestsLabel, nightsWord } from "@/components/booking/formatting";
import type { Party } from "@/lib/bookingDraft";

/**
 * «24–27 дек · 3 ночи · 2 взрослых» — краткая строка вместо полной полосы дат, когда даты уже
 * выбраны. Гости — только если гость их выбрал: «24–27 дек · 3 ночи». Общая для закреплённой
 * строки каталога (RoomsStickyBar) и свёрнутой строки полосы дат внутри формы заявки
 * (DateCheckPanel, задача 15): один текст, одна пунктуация.
 */
export function StaySummary({
  checkIn,
  checkOut,
  nights,
  party,
  className,
}: {
  checkIn: string;
  checkOut: string;
  nights: number;
  party?: Party | null;
  className?: string;
}) {
  return (
    <p className={className}>
      <span className="font-medium">{formatDateRange(checkIn, checkOut)}</span>
      <span className="opacity-65">
        {" · "}
        {nights} {nightsWord(nights)}
        {party && (
          <>
            {" · "}
            {guestsLabel(party.adults, party.children)}
          </>
        )}
      </span>
    </p>
  );
}
