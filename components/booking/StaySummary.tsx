import { formatDateRange, guestsLabel, nightsWord } from "@/components/booking/formatting";

/**
 * «24–27 дек · 3 ночи · 2 взрослых» — краткая строка вместо полной полосы дат, когда даты уже
 * выбраны. Общая для закреплённой строки каталога (RoomsStickyBar) и свёрнутой строки полосы
 * дат внутри формы заявки (DateCheckPanel, задача 15): один текст, одна пунктуация.
 */
export function StaySummary({
  checkIn,
  checkOut,
  nights,
  adults,
  // Не `children`: JSX резервирует это имя за собственными потомками элемента, а здесь —
  // число детей в заявке (тот же счётчик, что в BookingProvider).
  childrenCount,
  className,
}: {
  checkIn: string;
  checkOut: string;
  nights: number;
  adults: number;
  childrenCount: number;
  className?: string;
}) {
  return (
    <p className={className}>
      <span className="font-medium">{formatDateRange(checkIn, checkOut)}</span>
      <span className="opacity-65">
        {" · "}
        {nights} {nightsWord(nights)}
        {" · "}
        {guestsLabel(adults, childrenCount)}
      </span>
    </p>
  );
}
