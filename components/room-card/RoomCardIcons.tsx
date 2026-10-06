import type { SVGProps } from "react";
import { AreaIcon, BedIcon, CapacityIcon, SignatureIcon } from "@/components/rooms/RoomIcons";
import type { RoomCardSpecKey } from "@/lib/roomCardSpecs";

type IconProps = SVGProps<SVGSVGElement>;

/** Та же сетка 16×16 и толщина линии, что у components/rooms/RoomIcons.tsx */
const base: IconProps = {
  viewBox: "0 0 16 16",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.7,
  strokeLinecap: "round",
  strokeLinejoin: "round",
};

/** Вид — окно с горизонтом */
function ViewIcon(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <rect x="2" y="2.5" width="12" height="11" rx="1.5" />
      <path d="M2.5 10.5l3-3 2.5 2.5 2-2 3.5 3.5" />
    </svg>
  );
}

/** Количество комнат — план с перегородкой */
function RoomsIcon(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <rect x="2" y="2.5" width="12" height="11" rx="1.5" />
      <path d="M8 2.5v4M8 9.5v4M8 8h3" />
    </svg>
  );
}

/** Этаж — ступени */
function FloorIcon(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <path d="M2 13.5h3.5V10H9V6.5h3.5V3H14" />
    </svg>
  );
}

/** Балкон / терраса — ограждение */
function BalconyIcon(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <path d="M2 7.5h12M2 13.5h12M3.5 7.5v6M6.5 7.5v6M9.5 7.5v6M12.5 7.5v6" />
      <path d="M5 7.5V3.5a3 3 0 0 1 6 0v4" />
    </svg>
  );
}

/** Расположение — отметка на карте */
function LocationIcon(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <path d="M8 14s4.5-4.2 4.5-7.6a4.5 4.5 0 0 0-9 0C3.5 9.8 8 14 8 14Z" />
      <circle cx="8" cy="6.4" r="1.6" />
    </svg>
  );
}

/** Системная иконка каждого типа характеристики: владелец её не выбирает и не меняет */
export const roomCardSpecIcons: Record<RoomCardSpecKey, (props: IconProps) => React.JSX.Element> = {
  area: AreaIcon,
  capacity: CapacityIcon,
  view: ViewIcon,
  rooms: RoomsIcon,
  floor: FloorIcon,
  balcony: BalconyIcon,
  feature: SignatureIcon,
  beds: BedIcon,
  location: LocationIcon,
};
