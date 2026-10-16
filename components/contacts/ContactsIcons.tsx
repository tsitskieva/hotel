import type { SVGProps } from "react";
import type { ContactsHowToGetKind } from "@/types";
import { distanceIcons } from "@/components/landing/LocationIcons";

/* Контурные иконки того же семейства, что LocationIcons и ContactIcons (сетка 16, штрих 1.7, скруглённые
   концы): телефон, почта и метка берутся оттуда, здесь только недостающие чат и автомобиль. */

type IconProps = SVGProps<SVGSVGElement>;

const base: IconProps = {
  viewBox: "0 0 16 16",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.7,
  strokeLinecap: "round",
  strokeLinejoin: "round",
  "aria-hidden": true,
};

export function ChatIcon(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <path d="M13.5 7.6c0 2.6-2.5 4.6-5.5 4.6-.7 0-1.4-.1-2-.3L3 13l.8-2.4A4.3 4.3 0 0 1 2.5 7.6c0-2.6 2.5-4.6 5.5-4.6s5.5 2 5.5 4.6Z" />
    </svg>
  );
}

export function CarIcon(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <path d="M2.6 9.4V8.2c0-.5.2-1 .6-1.3L4.4 5c.3-.6.8-.9 1.5-.9h4.2c.7 0 1.2.3 1.5.9l1.2 1.9c.4.3.6.8.6 1.3v1.2" />
      <path d="M2.6 9.4h10.8v2.2a.7.7 0 0 1-.7.7h-.9a.7.7 0 0 1-.7-.7v-.5H4.9v.5a.7.7 0 0 1-.7.7h-.9a.7.7 0 0 1-.7-.7V9.4Z" />
      <circle cx="5" cy="7.7" r=".5" />
      <circle cx="11" cy="7.7" r=".5" />
    </svg>
  );
}

/** Иконка пункта «Как добраться»: самолёт и поезд — те же, что у ориентиров расположения */
export const howToGetIcons: Record<ContactsHowToGetKind, (props: IconProps) => React.JSX.Element> = {
  car: CarIcon,
  airport: distanceIcons.plane,
  train: distanceIcons.train,
};
