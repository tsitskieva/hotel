import type { SVGProps } from "react";

/* Контурный значок того же семейства, что LocationIcons и ContactIcons (сетка 16, штрих 1.7, скруглённые концы):
   QR — три «глазка» и модули кода; маршрут — две точки и путь. Телефон, почта и метка берутся из ContactIcons / LocationIcons. */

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

export function QrIcon(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <rect x="2" y="2" width="4.2" height="4.2" rx=".8" />
      <rect x="9.8" y="2" width="4.2" height="4.2" rx=".8" />
      <rect x="2" y="9.8" width="4.2" height="4.2" rx=".8" />
      <path d="M9.8 9.8h1.6M13.4 9.8H14M9.8 12h.01M12.2 12H14M9.8 14h2M14 14h.01" />
    </svg>
  );
}

/** Маршрут: начальная точка, путь с поворотом и конечная точка */
export function RouteIcon(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <circle cx="3.6" cy="12.4" r="1.4" />
      <circle cx="12.4" cy="3.6" r="1.4" />
      <path d="M5 12.4h4.6a2.4 2.4 0 0 0 0-4.8H6.4a2.4 2.4 0 0 1 0-4H11" />
    </svg>
  );
}
