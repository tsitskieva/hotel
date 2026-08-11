import type { SVGProps } from "react";
import type { LocationDistanceIcon } from "@/types";

type IconProps = SVGProps<SVGSVGElement>;

const base: IconProps = {
  viewBox: "0 0 16 16",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.7,
  strokeLinecap: "round",
  strokeLinejoin: "round",
};

export function PinIcon(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <path d="M8 14s5-4.6 5-8.2A5 5 0 0 0 3 5.8C3 9.4 8 14 8 14Z" />
      <circle cx="8" cy="5.8" r="1.6" />
    </svg>
  );
}

function WalkIcon(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <circle cx="8" cy="2.6" r="1.2" />
      <path d="M8 4.3v4.2M8 5.6 5.5 7.2M8 5.6l2.5 1M8 8.5 6 13M8 8.5l2.3 4.2" />
    </svg>
  );
}

function BriefcaseIcon(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <rect x="2" y="6" width="12" height="7.5" rx="1.3" />
      <path d="M6.1 6V4.7c0-.7.55-1.2 1.2-1.2h1.4c.65 0 1.2.55 1.2 1.2V6" />
      <path d="M2 9.6h12" />
    </svg>
  );
}

function TrainIcon(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <rect x="3.5" y="2.3" width="9" height="8.8" rx="3" />
      <circle cx="6" cy="6.3" r="0.85" />
      <circle cx="10" cy="6.3" r="0.85" />
      <path d="M5 11.1 3.6 13M11 11.1 12.4 13" />
    </svg>
  );
}

function PlaneIcon(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <path d="M8 1.8v10.6" />
      <path d="M2.3 9.6 8 7.2l5.7 2.4" />
      <path d="M6.3 13.4 8 12.2l1.7 1.2" />
    </svg>
  );
}

export const distanceIcons: Record<LocationDistanceIcon, (props: IconProps) => React.JSX.Element> = {
  walk: WalkIcon,
  briefcase: BriefcaseIcon,
  train: TrainIcon,
  plane: PlaneIcon,
};
