import type { SVGProps } from "react";
import { serviceFactIcons } from "@/components/services/ServiceIcons";
import type { LeisureFactType } from "@/types/leisure";

type IconProps = SVGProps<SVGSVGElement>;

/* Та же семья, что ServiceIcons: сетка 24, линия 1.5, скруглённые концы. Значок типа факта системный: часть берётся из
   набора услуг, остальные дорисованы в том же стиле. Владелец значки не выбирает. */
const base: IconProps = {
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.5,
  strokeLinecap: "round",
  strokeLinejoin: "round",
  "aria-hidden": true,
};

export function RouteIcon(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <circle cx="6.5" cy="17.5" r="2" />
      <circle cx="17.5" cy="6.5" r="2" />
      <path d="M8.5 17.5H14a3 3 0 0 0 0-6h-4a3 3 0 0 1 0-6h5.5" />
    </svg>
  );
}

export function CalendarIcon(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <rect x="4" y="5.5" width="16" height="14" rx="2.5" />
      <path d="M4 10h16M8.5 3.5v4M15.5 3.5v4" />
    </svg>
  );
}

export function GaugeIcon(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <path d="M4.5 16.5a8 8 0 1 1 15 0" />
      <path d="m12 14 3.5-4.5" />
      <circle cx="12" cy="14.5" r="1" />
    </svg>
  );
}

export function CompassIcon(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <circle cx="12" cy="12" r="8.5" />
      <path d="m14.8 9.2-1.6 4-4 1.6 1.6-4z" />
    </svg>
  );
}

export function SparkIcon(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <path d="M12 4.5 13.8 10l5.7 2-5.7 2L12 19.5 10.2 14l-5.7-2 5.7-2z" />
    </svg>
  );
}

export function CheckIcon(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <path d="m5.5 12.5 4 4 9-9" />
    </svg>
  );
}

export const leisureFactIcons: Record<LeisureFactType, (props: IconProps) => React.JSX.Element> = {
  travel: RouteIcon,
  duration: serviceFactIcons.duration,
  format: serviceFactIcons.capacity,
  season: CalendarIcon,
  best_time: serviceFactIcons.clock,
  level: GaugeIcon,
  booking: serviceFactIcons.booking,
  place: serviceFactIcons.location,
  time: serviceFactIcons.clock,
  kind: CompassIcon,
  schedule: CalendarIcon,
  participation: serviceFactIcons.availability,
  preparation: serviceFactIcons.bring,
  route: CompassIcon,
  highlight: SparkIcon,
};
