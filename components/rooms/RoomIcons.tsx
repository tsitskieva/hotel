import type { SVGProps } from "react";
import type { RoomAmenityIcon } from "@/types";

type IconProps = SVGProps<SVGSVGElement>;

const base: IconProps = {
  viewBox: "0 0 16 16",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.7,
  strokeLinecap: "round",
  strokeLinejoin: "round",
};

export function AreaIcon(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <path d="M2 5.5V2h3.5M14 5.5V2h-3.5M2 10.5V14h3.5M14 10.5V14h-3.5" />
    </svg>
  );
}

export function CapacityIcon(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <circle cx="8" cy="5" r="2.3" />
      <path d="M3.3 13.2c.5-2.6 2.3-4 4.7-4s4.2 1.4 4.7 4" />
    </svg>
  );
}

export function BedIcon(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <path d="M2 13V6.5a1.5 1.5 0 0 1 1.5-1.5H8v3" />
      <path d="M2 10.5h12a1 1 0 0 1 1 1V13" />
      <path d="M8 8H12.5A1.5 1.5 0 0 1 14 9.5v1" />
      <circle cx="5.2" cy="6.8" r="1" />
    </svg>
  );
}

export function SignatureIcon(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <path d="M8 2.2c.35 2 1.1 2.75 3.1 3.1-2 .35-2.75 1.1-3.1 3.1-.35-2-1.1-2.75-3.1-3.1 2-.35 2.75-1.1 3.1-3.1Z" />
      <path d="M12.6 9.8c.2 1.05.6 1.45 1.65 1.65-1.05.2-1.45.6-1.65 1.65-.2-1.05-.6-1.45-1.65-1.65 1.05-.2 1.45-.6 1.65-1.65Z" />
    </svg>
  );
}

export function ComfortIcon(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <path d="M3 8.5V6a1.5 1.5 0 0 1 1.5-1.5h7A1.5 1.5 0 0 1 13 6v2.5" />
      <path d="M2.3 8.5h11.4a1 1 0 0 1 1 1V11a1 1 0 0 1-1 1H2.3a1 1 0 0 1-1-1V9.5a1 1 0 0 1 1-1Z" />
      <path d="M2.7 12v1.3M13.3 12v1.3" />
    </svg>
  );
}

export function BathroomIcon(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <path d="M8 2.2c1.8 2.2 2.7 3.9 2.7 5.4a2.7 2.7 0 1 1-5.4 0c0-1.5.9-3.2 2.7-5.4Z" />
      <path d="M4.4 13.5h7.2" />
    </svg>
  );
}

export function TechIcon(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <path d="M2.3 6.6a8 8 0 0 1 11.4 0" />
      <path d="M4.6 9a4.7 4.7 0 0 1 6.8 0" />
      <path d="M6.9 11.3a1.5 1.5 0 0 1 2.2 0" />
      <circle cx="8" cy="13" r="0.9" fill="currentColor" stroke="none" />
    </svg>
  );
}

export function ServiceIcon(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <path d="M8 2.6a1 1 0 0 1 1 1v.6a4.2 4.2 0 0 1 3.4 4.1v2l1 1.7H2.6l1-1.7v-2a4.2 4.2 0 0 1 3.4-4.1V3.6a1 1 0 0 1 1-1Z" />
      <path d="M6.2 13.6a1.8 1.8 0 0 0 3.6 0" />
    </svg>
  );
}

export function CheckInIcon(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <path d="M6.5 2.5h-2A1.5 1.5 0 0 0 3 4v8a1.5 1.5 0 0 0 1.5 1.5h2" />
      <path d="M6.5 8H14M11 5l3 3-3 3" />
    </svg>
  );
}

export function CheckOutIcon(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <path d="M9.5 2.5h2A1.5 1.5 0 0 1 13 4v8a1.5 1.5 0 0 1-1.5 1.5h-2" />
      <path d="M9.5 8H2M5 5 2 8l3 3" />
    </svg>
  );
}

export function ExtraBedIcon(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <circle cx="11.5" cy="4.5" r="2.2" />
      <path d="M11.5 3.2v2.6M10.2 4.5h2.6" />
      <path d="M2 13V7.5A1.2 1.2 0 0 1 3.2 6.3H8v2.2" />
      <path d="M2 11h10.5a1 1 0 0 1 1 1v1" />
    </svg>
  );
}

export const roomAmenityIcons: Record<RoomAmenityIcon, (props: IconProps) => React.JSX.Element> = {
  comfort: ComfortIcon,
  bathroom: BathroomIcon,
  tech: TechIcon,
  service: ServiceIcon,
};
