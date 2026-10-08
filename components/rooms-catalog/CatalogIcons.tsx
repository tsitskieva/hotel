import type { SVGProps } from "react";
import type { RoomsPageTrustItem } from "@/types";

type IconProps = SVGProps<SVGSVGElement>;

const base: IconProps = {
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.5,
  strokeLinecap: "round",
  strokeLinejoin: "round",
  "aria-hidden": true,
};

/** Прямое бронирование — здание отеля с отметкой */
export function DirectIcon(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <path d="M4 20V7.5L12 4l8 3.5V20" />
      <path d="M2.5 20h19" />
      <path d="M9.5 20v-4.5h5V20" />
      <circle cx="12" cy="10" r="1.4" />
    </svg>
  );
}

/** Актуальная занятость — календарь с галочкой */
export function AvailabilityIcon(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <rect x="3.5" y="5" width="17" height="15" rx="2.5" />
      <path d="M3.5 9.5h17M8 3v4M16 3v4" />
      <path d="M9 14.5l2 2 4-4" />
    </svg>
  );
}

/** Понятная стоимость — ценник */
export function PriceIcon(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <path d="M20.5 5v6.2a2 2 0 0 1-.6 1.4l-7.3 7.3a1.5 1.5 0 0 1-2.1 0l-6.4-6.4a1.5 1.5 0 0 1 0-2.1l7.3-7.3a2 2 0 0 1 1.4-.6H19A1.5 1.5 0 0 1 20.5 5Z" />
      <circle cx="16.3" cy="7.7" r="1.3" />
    </svg>
  );
}

export const trustIcons: Record<RoomsPageTrustItem["icon"], (props: IconProps) => React.JSX.Element> =
  {
    direct: DirectIcon,
    availability: AvailabilityIcon,
    price: PriceIcon,
  };

export function ArrowLeftIcon(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <path d="M15 6l-6 6 6 6" />
    </svg>
  );
}

export function ArrowRightIcon(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <path d="M9 6l6 6-6 6" />
    </svg>
  );
}

export function CheckIcon(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <path d="M5 12.5l4.5 4.5L19 7" />
    </svg>
  );
}

/** Раскрыть: список сортировки, группа удобств в фильтрах */
export function ChevronDownIcon(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <path d="M6 9.5l6 6 6-6" />
    </svg>
  );
}

/** Сортировка — две стрелки в противоположные стороны */
export function SortIcon(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <path d="M8 5v14M4.5 8.5L8 5l3.5 3.5" />
      <path d="M16 19V5M12.5 15.5L16 19l3.5-3.5" />
    </svg>
  );
}

/** Сервисный блок перед футером — поддержка на связи */
/** Добавить в подборку — тот же штрих, что у галочки «в подборке» */
export function PlusIcon(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <path d="M12 5v14M5 12h14" />
    </svg>
  );
}

export function SupportIcon(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <path d="M5 14v-2a7 7 0 0 1 14 0v2" />
      <path d="M5 13.5h1.6a1 1 0 0 1 1 1v3a1 1 0 0 1-1 1H5.6A1.6 1.6 0 0 1 4 16.9v-1.8a1.6 1.6 0 0 1 1-1.6Z" />
      <path d="M19 13.5h-1.6a1 1 0 0 0-1 1v3a1 1 0 0 0 1 1H18a1.6 1.6 0 0 0 1.6-1.6v-1.8a1.6 1.6 0 0 0-.6-1.6Z" />
      <path d="M18 18.5v.5a2.5 2.5 0 0 1-2.5 2.5H13" />
    </svg>
  );
}
