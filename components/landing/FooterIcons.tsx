import type { SVGProps } from "react";

type IconProps = SVGProps<SVGSVGElement>;

/* Контурные значки подвала в семействе сайта: сетка 24, линия 1.5, скруглённые концы. Декоративные: смысл дублирует текст рядом. */
const base: IconProps = {
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.5,
  strokeLinecap: "round",
  strokeLinejoin: "round",
  "aria-hidden": true,
};

export function FooterPhoneIcon(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <path d="M5.2 3.8h3.3l1.7 4.2-2.1 1.4a11.5 11.5 0 0 0 5.5 5.5l1.4-2.1 4.2 1.7v3.3a1.7 1.7 0 0 1-1.8 1.7A15.6 15.6 0 0 1 3.5 5.6 1.7 1.7 0 0 1 5.2 3.8Z" />
    </svg>
  );
}

export function FooterMailIcon(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <rect x="3.5" y="5.5" width="17" height="13" rx="2.2" />
      <path d="m4.5 7.5 7.5 5.8 7.5-5.8" />
    </svg>
  );
}
