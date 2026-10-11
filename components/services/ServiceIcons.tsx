import type { SVGProps } from "react";
import type { ServiceFactIcon } from "@/lib/serviceFacts";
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

/* ── Иконки типов фактов услуги (lib/serviceFacts.ts). Часы и кошелёк — выше ── */

/* Предварительная запись — календарь с отметкой */
function BookingFactIcon(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <rect x="3.5" y="5" width="17" height="15.5" rx="2.5" />
      <path d="M3.5 9.5h17M8 3v4M16 3v4" />
      <path d="M9 14.5l2 2 4-4" />
    </svg>
  );
}

/* Вместимость — двое гостей */
function CapacityFactIcon(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <circle cx="9" cy="8" r="3" />
      <path d="M3.5 19.5c.4-3.3 2.5-5.5 5.5-5.5s5.1 2.2 5.5 5.5" />
      <circle cx="16.5" cy="9" r="2.5" />
      <path d="M16 14.1c2.6.1 4.1 2.1 4.5 5.4" />
    </svg>
  );
}

/* Расположение — метка на карте */
function LocationFactIcon(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <path d="M12 21s-6.5-6-6.5-11a6.5 6.5 0 0 1 13 0c0 5-6.5 11-6.5 11Z" />
      <circle cx="12" cy="10" r="2.5" />
    </svg>
  );
}

/* Продолжительность — песочные часы */
function DurationFactIcon(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <path d="M7 3.5h10M7 20.5h10" />
      <path d="M8 3.5c0 4 4 5.5 4 8.5s-4 4.5-4 8.5M16 3.5c0 4-4 5.5-4 8.5s4 4.5 4 8.5" />
    </svg>
  );
}

/* Возрастные ограничения — гость со знаком «плюс» */
function AgeFactIcon(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <circle cx="10" cy="8" r="3" />
      <path d="M4 19.5c.4-3.3 2.6-5.5 6-5.5 1.6 0 2.9.5 3.9 1.3" />
      <path d="M18 13.5v6M15 16.5h6" />
    </svg>
  );
}

/* Доступность — отметка в круге */
function AvailabilityFactIcon(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M8.5 12.2l2.3 2.3 4.7-4.7" />
    </svg>
  );
}

/* Ограничение — знак внимания */
function RestrictionFactIcon(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <path d="M10.3 4.8 3.2 17.5A2 2 0 0 0 5 20.5h14a2 2 0 0 0 1.8-3L13.7 4.8a2 2 0 0 0-3.4 0Z" />
      <path d="M12 9.5v4.5M12 17h.01" />
    </svg>
  );
}

/* Что взять с собой — сумка */
function BringFactIcon(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <path d="M5.5 8.5h13l-1 12h-11Z" />
      <path d="M9 8.5V7a3 3 0 0 1 6 0v1.5" />
    </svg>
  );
}

/** Иконка типа факта — системная, владелец её не выбирает */
export const serviceFactIcons: Record<ServiceFactIcon, (props: IconProps) => React.JSX.Element> = {
  clock: ClockIcon,
  wallet: WalletIcon,
  booking: BookingFactIcon,
  capacity: CapacityFactIcon,
  location: LocationFactIcon,
  duration: DurationFactIcon,
  age: AgeFactIcon,
  availability: AvailabilityFactIcon,
  restriction: RestrictionFactIcon,
  bring: BringFactIcon,
};
