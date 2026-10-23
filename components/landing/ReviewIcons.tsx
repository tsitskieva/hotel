import type { SVGProps } from "react";
import type { ReviewHighlightIcon } from "@/types";

type IconProps = SVGProps<SVGSVGElement>;

/* Та же семья, что ServiceIcons, AboutIcons и CatalogIcons: сетка 24, линия 1.5, скруглённые концы. */
const base: IconProps = {
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.5,
  strokeLinecap: "round",
  strokeLinejoin: "round",
  "aria-hidden": true,
};

/** Тишина: динамик, перечёркнутый косой чертой */
function QuietIcon(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <path d="M4 9.5h3l4.5-3.5v12L7 14.5H4a.5.5 0 0 1-.5-.5v-4a.5.5 0 0 1 .5-.5Z" />
      <path d="M16 9.5l5 5M21 9.5l-5 5" />
    </svg>
  );
}

/** Расположение: метка карты */
function LocationIcon(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <path d="M12 21s6.5-5.7 6.5-11A6.5 6.5 0 0 0 5.5 10c0 5.3 6.5 11 6.5 11Z" />
      <circle cx="12" cy="10" r="2.3" />
    </svg>
  );
}

/** Персонал: два человека */
function StaffIcon(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <circle cx="9" cy="8.5" r="3" />
      <path d="M3.5 19c0-3 2.5-5 5.5-5s5.5 2 5.5 5" />
      <circle cx="17" cy="9.5" r="2.3" />
      <path d="M16.5 14.2c2.6-.1 4.5 1.6 4.5 4.3" />
    </svg>
  );
}

/** Вид из окна: горы под солнцем */
function ViewIcon(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <path d="M3 19.5l6.5-11 4 6.5 2-3 5.5 7.5Z" />
      <circle cx="17" cy="6.5" r="1.8" />
    </svg>
  );
}

/** Чистота: искры */
function CleanIcon(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <path d="M10 4l1.6 4.4L16 10l-4.4 1.6L10 16l-1.6-4.4L4 10l4.4-1.6Z" />
      <path d="M18 14.5l.8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8Z" />
    </svg>
  );
}

/** Заселение: ключ */
function CheckinIcon(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <circle cx="8" cy="15" r="3.5" />
      <path d="M10.5 12.5L20 3M16.5 6.5l2.5 2.5M13.5 9.5l1.8 1.8" />
    </svg>
  );
}

const ICONS: Record<ReviewHighlightIcon, (props: IconProps) => React.JSX.Element> = {
  quiet: QuietIcon,
  location: LocationIcon,
  staff: StaffIcon,
  view: ViewIcon,
  clean: CleanIcon,
  checkin: CheckinIcon,
};

export function ReviewHighlightGlyph({ name, ...props }: IconProps & { name: ReviewHighlightIcon }) {
  const Icon = ICONS[name];
  return <Icon {...props} />;
}
