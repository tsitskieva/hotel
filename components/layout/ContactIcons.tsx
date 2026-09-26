import type { SVGProps } from "react";

/* Контурные иконки того же семейства, что LocationIcons (сетка 16, штрих 1.7, скруглённые концы):
   Pin берётся оттуда, здесь только недостающие телефон и почта. */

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

export function PhoneIcon(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <path d="M3.3 2.3h2.2l1.1 2.8-1.3.9a8.2 8.2 0 0 0 3.7 3.7l.9-1.3 2.8 1.1v2.2c0 .7-.6 1.3-1.3 1.3A10.4 10.4 0 0 1 2 3.6c0-.7.6-1.3 1.3-1.3Z" />
    </svg>
  );
}

export function MailIcon(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <rect x="2" y="3.4" width="12" height="9.2" rx="1.6" />
      <path d="m2.6 4.9 5.4 4.2 5.4-4.2" />
    </svg>
  );
}
