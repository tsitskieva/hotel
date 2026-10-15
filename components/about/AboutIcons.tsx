import type { SVGProps } from "react";

type IconProps = SVGProps<SVGSVGElement>;

/* Та же семья, что ServiceIcons: сетка 24, линия 1.5, скруглённые концы. Для /about в системе не хватало двух
   значков: календаря без галочки («бронь» в ServiceIcons) и настольного звонка стойки регистрации (`ServiceIcon` в
   RoomIcons — обычный колокольчик, не звонок). Кровать и метка карты берутся готовые (RoomIcons, LocationIcons). */
const base: IconProps = {
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.5,
  strokeLinecap: "round",
  strokeLinejoin: "round",
  "aria-hidden": true,
};

export function CalendarIcon(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <rect x="3.5" y="5" width="17" height="15.5" rx="2.5" />
      <path d="M3.5 9.5h17M8 3v4M16 3v4" />
    </svg>
  );
}

/** Настольный звонок стойки регистрации: купол, кнопка сверху, основание */
export function ConciergeBellIcon(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <path d="M4.5 16.5a7.5 7.5 0 0 1 15 0" />
      <path d="M12 9V7M10 7h4" />
      <path d="M3 16.5h18v2a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 18.5v-2Z" />
    </svg>
  );
}
