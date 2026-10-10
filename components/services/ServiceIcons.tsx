import type { SVGProps } from "react";
import type { ServiceCategoryIcon } from "@/types";

type IconProps = SVGProps<SVGSVGElement>;

/* Та же семья, что CatalogIcons: сетка 24, линия 1.5, скруглённые концы. */
const base: IconProps = {
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.5,
  strokeLinecap: "round",
  strokeLinejoin: "round",
  "aria-hidden": true,
};

export function ClockIcon(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 7.5V12l3 2" />
    </svg>
  );
}

export function WalletIcon(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <path d="M4 7.5A2.5 2.5 0 0 1 6.5 5H17a1.5 1.5 0 0 1 1.5 1.5V8" />
      <rect x="3.5" y="8" width="17" height="11" rx="2.5" />
      <path d="M20.5 12H17a1.5 1.5 0 0 0 0 3h3.5" />
    </svg>
  );
}

export function ArrowRightIcon(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <path d="M5 12h14M13.5 6.5 19 12l-5.5 5.5" />
    </svg>
  );
}

function HotelIcon(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <path d="M4 20V7.5L12 4l8 3.5V20" />
      <path d="M2.5 20h19" />
      <path d="M9.5 20v-4.5h5V20" />
      <path d="M8.5 10.5h.01M12 10.5h.01M15.5 10.5h.01" />
    </svg>
  );
}

function TripIcon(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <rect x="5" y="7" width="14" height="12" rx="2.5" />
      <path d="M9 7V5.5A1.5 1.5 0 0 1 10.5 4h3A1.5 1.5 0 0 1 15 5.5V7" />
      <path d="M9.5 7v12M14.5 7v12" />
      <path d="M8 19v1.5M16 19v1.5" />
    </svg>
  );
}

function WorkIcon(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <rect x="3.5" y="7.5" width="17" height="12" rx="2.5" />
      <path d="M9 7.5V6a1.5 1.5 0 0 1 1.5-1.5h3A1.5 1.5 0 0 1 15 6v1.5" />
      <path d="M3.5 12.5h17" />
    </svg>
  );
}

function RequestIcon(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <path d="M5 17a7 7 0 0 1 14 0" />
      <path d="M3.5 17h17" />
      <path d="M12 10V8.5M10.5 8.5h3" />
      <path d="M5.5 20h13" />
    </svg>
  );
}

function WellnessIcon(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <path d="M12 20c-4.5-1.5-7-4.8-7-9.5 3.5 0 6 1.4 7 4 1-2.6 3.5-4 7-4 0 4.7-2.5 8-7 9.5Z" />
      <path d="M12 14.5C10.8 11.8 11 8 12 4c1 4 1.2 7.8 0 10.5Z" />
    </svg>
  );
}

function FamilyIcon(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <circle cx="8.5" cy="7.5" r="2.5" />
      <circle cx="16.5" cy="9.5" r="2" />
      <path d="M3.5 19.5c.4-3.3 2.3-5.5 5-5.5s4.6 2.2 5 5.5" />
      <path d="M14 15.3c.7-.6 1.5-.8 2.5-.8 2.2 0 3.6 1.8 4 5" />
    </svg>
  );
}

/* Тарелка между вилкой и ножом */
function FoodIcon(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <circle cx="12" cy="12" r="4" />
      <path d="M4.5 4v4a1.5 1.5 0 0 0 3 0V4M6 9.5V20" />
      <path d="M19.5 20V4C17.9 5 17 7 17 9.5V13h2.5" />
    </svg>
  );
}

export const serviceCategoryIcons: Record<ServiceCategoryIcon, (props: IconProps) => React.JSX.Element> = {
  hotel: HotelIcon,
  trip: TripIcon,
  work: WorkIcon,
  request: RequestIcon,
  wellness: WellnessIcon,
  family: FamilyIcon,
  food: FoodIcon,
};
