import type { SVGProps } from "react";
import { RestaurantIcon } from "@/components/restaurant/RestaurantIcons";

type IconProps = SVGProps<SVGSVGElement>;

/* Та же семья, что AboutIcons, ReviewIcons и RestaurantIcons: сетка 24, линия 1.5, скруглённые концы.
   Чашка и метка расположения берутся готовые из RestaurantIcons; здесь только то, чего в наборе не было:
   звезда, парковка, Wi-Fi, календари заезда и выезда. Декоративные: смысл всегда дублирует текст рядом. */
const base: IconProps = {
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.5,
  strokeLinecap: "round",
  strokeLinejoin: "round",
  "aria-hidden": true,
};

function StarIcon(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <path d="m12 3.6 2.55 5.3 5.8.8-4.2 4.1 1 5.75L12 16.8l-5.15 2.75 1-5.75-4.2-4.1 5.8-.8L12 3.6Z" />
    </svg>
  );
}

function ParkingIcon(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <rect x="4" y="4" width="16" height="16" rx="3" />
      <path d="M9.5 16.5V7.8h3.1a2.6 2.6 0 0 1 0 5.2H9.5" />
    </svg>
  );
}

function WifiIcon(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <path d="M3.5 9.4a12 12 0 0 1 17 0" />
      <path d="M6.6 12.7a7.6 7.6 0 0 1 10.8 0" />
      <path d="M9.7 16a3.2 3.2 0 0 1 4.6 0" />
      <circle cx="12" cy="19" r="0.7" fill="currentColor" />
    </svg>
  );
}

function CheckCircleIcon(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <circle cx="12" cy="12" r="8.5" />
      <path d="m8.4 12.3 2.5 2.5 4.7-5" />
    </svg>
  );
}

function TagIcon(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <path d="M3.8 12.4V5.2a1.4 1.4 0 0 1 1.4-1.4h7.2a1.4 1.4 0 0 1 1 .4l7.2 7.2a1.4 1.4 0 0 1 0 2l-6.6 6.6a1.4 1.4 0 0 1-2 0l-7.2-7.2a1.4 1.4 0 0 1-.4-1Z" />
      <circle cx="8.3" cy="8.3" r="1.3" />
    </svg>
  );
}

function ChatIcon(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <path d="M20 11.5a7.5 7.5 0 0 1-10.9 6.7L4 19.5l1.4-4.3A7.5 7.5 0 1 1 20 11.5Z" />
      <path d="M8.5 10.5h7M8.5 13.5h4" />
    </svg>
  );
}

/** Календарь со стрелкой, входящей слева: заезд */
export function CalendarInIcon(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <rect x="8" y="4.5" width="12.5" height="15.5" rx="2.5" />
      <path d="M8 9.5h12.5M12.5 3v3M16.5 3v3" />
      <path d="M2.5 14.8h7.5M7.6 12.4l2.4 2.4-2.4 2.4" />
    </svg>
  );
}

/** Календарь со стрелкой, выходящей вправо: выезд */
export function CalendarOutIcon(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <rect x="3.5" y="4.5" width="12.5" height="15.5" rx="2.5" />
      <path d="M3.5 9.5H16M8 3v3M12 3v3" />
      <path d="M12.5 14.8H21.5M19.1 12.4l2.4 2.4-2.4 2.4" />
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

/** Метка расположения перед надзаголовком «ЦЕНТР ГОРОДА» */
export function HeroPinIcon({ className }: { className?: string }) {
  return <RestaurantIcon name="pin" className={className} />;
}

/**
 * Значок преимущества по его порядковому номеру в `siteConfig.hero.trustItems` (рейтинг, завтрак,
 * парковка, Wi-Fi). Подписи задаёт конфиг, значок — порядок, как и прежняя звезда у первого пункта.
 * Лишние пункты получают нейтральную галочку, чтобы ряд плашек оставался одинаковым.
 */
export function HeroTrustIcon({ index, className }: { index: number; className?: string }) {
  if (index === 1) return <RestaurantIcon name="cup" className={className} />;
  const Icon = [StarIcon, undefined, ParkingIcon, WifiIcon][index] ?? CheckCircleIcon;
  return <Icon className={`shrink-0 ${className ?? ""}`} />;
}

/**
 * Значок преимущества блока «Прямое бронирование» по порядку в `siteConfig.directBooking.highlights`:
 * условия (ценник), связь с отелем (диалог), подтверждение (галка в круге). Лишние пункты — та же галка.
 */
export function BookingBenefitIcon({ index, className }: { index: number; className?: string }) {
  const Icon = [TagIcon, ChatIcon, CheckCircleIcon][index] ?? CheckCircleIcon;
  return <Icon className={`shrink-0 ${className ?? ""}`} />;
}
