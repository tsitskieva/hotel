import type { SVGProps } from "react";
import type { SocialPlatform } from "@/lib/socialPlatforms";

/* Библиотеки иконок в проекте нет — все иконки инлайн-SVG (см. LocationIcons).
   Брендовые глифы соцсетей рисуем заливкой: контурная версия делает их
   неузнаваемыми в размере 16px. */

type IconProps = SVGProps<SVGSVGElement>;

const base: IconProps = {
  viewBox: "0 0 24 24",
  fill: "currentColor",
  "aria-hidden": true,
};

function TelegramIcon(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <path d="M20.9 4.3 3.4 11.05c-.95.38-.94.9-.17 1.14l4.38 1.37 1.7 5.18c.2.57.1.8.7.8.46 0 .67-.21.93-.47l2.13-2.07 4.43 3.27c.81.45 1.4.22 1.6-.76l2.9-13.66c.3-1.2-.46-1.75-1.1-1.46Zm-3.34 3.9-8.05 7.1-.32 3.4-1.63-5 10-6.31c.35-.22.68-.1.4.2Z" />
    </svg>
  );
}

function WhatsAppIcon(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <path d="M12.02 2.5c-5.24 0-9.5 4.24-9.5 9.46 0 1.67.44 3.3 1.28 4.74L2.5 21.5l4.94-1.28a9.55 9.55 0 0 0 4.58 1.16h.01c5.24 0 9.5-4.24 9.5-9.46 0-2.53-.99-4.9-2.78-6.69a9.47 9.47 0 0 0-6.73-2.73Zm0 17.03h-.01a7.9 7.9 0 0 1-4.02-1.1l-.29-.17-2.98.78.8-2.89-.19-.3a7.83 7.83 0 0 1-1.21-4.19c0-4.34 3.55-7.87 7.9-7.87 2.11 0 4.09.82 5.58 2.31a7.82 7.82 0 0 1 2.31 5.57c0 4.34-3.55 7.86-7.89 7.86Zm4.33-5.89c-.24-.12-1.4-.69-1.62-.77-.22-.08-.38-.12-.53.12-.16.24-.61.77-.75.93-.14.16-.28.18-.51.06a6.4 6.4 0 0 1-1.9-1.17 7.15 7.15 0 0 1-1.32-1.63c-.14-.24-.02-.37.1-.49.11-.11.24-.28.36-.42.12-.14.16-.24.24-.4.08-.16.04-.3-.02-.42-.06-.12-.53-1.28-.73-1.75-.19-.46-.38-.4-.53-.4l-.45-.01a.87.87 0 0 0-.63.29c-.21.24-.82.8-.82 1.96s.84 2.27.96 2.43c.12.16 1.65 2.51 4 3.52.56.24 1 .38 1.34.49.56.18 1.07.15 1.48.09.45-.07 1.4-.57 1.59-1.12.2-.55.2-1.02.14-1.12-.06-.1-.22-.16-.46-.28Z" />
    </svg>
  );
}

function VkIcon(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <path d="M12.86 19.5c-6.36 0-10.4-4.36-10.55-11.57h3.19c.1 5.29 2.5 7.55 4.32 8V7.93h3.04v4.51c1.75-.19 3.58-2.22 4.2-4.51h2.98a8.36 8.36 0 0 1-3.83 5.5 8.67 8.67 0 0 1 4.49 4.9h-3.29c-.7-2.13-2.36-3.79-4.55-4.01v4.01h-.36l.36 1.17Z" />
    </svg>
  );
}

/* MAX, Одноклассники, YouTube и Rutube — упрощённые заливные глифы в той же сетке 24, без брендовых цветов (цвет задаёт
   стиль «Панорамы»). Это не официальные логотипы: при необходимости студия заменит path на фирменный файл платформы. */
function MaxIcon(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <path fillRule="evenodd" d="M12 2.5c-5.5 0-9 3.3-9 9 0 2.2.6 4.2 1.7 5.7L4 21.5l4.2-1.1c1.1.5 2.3.8 3.8.8 5.5 0 9-3.5 9-9.2 0-5.5-3.5-9-9-9ZM8 8.2h1.8l2.2 4 2.2-4H16v7.6h-1.7V11l-2.3 4h-.1L9.7 11v4.8H8V8.2Z" />
    </svg>
  );
}

function OkIcon(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <path d="M12 11.5a4.2 4.2 0 1 0 0-8.4 4.2 4.2 0 0 0 0 8.4Zm0-6.1a1.9 1.9 0 1 1 0 3.8 1.9 1.9 0 0 1 0-3.8Zm4.9 7.4a1.2 1.2 0 0 0-1.6-.4c-1.9 1.2-4.6 1.2-6.6 0a1.2 1.2 0 1 0-1.3 2c.8.5 1.7.9 2.6 1.1l-2.5 2.5a1.2 1.2 0 1 0 1.7 1.7l2.3-2.4 2.4 2.4a1.2 1.2 0 0 0 1.7-1.7l-2.5-2.5c.9-.2 1.8-.6 2.6-1.1a1.2 1.2 0 0 0 .4-1.6Z" />
    </svg>
  );
}

function YouTubeIcon(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <path fillRule="evenodd" d="M21.6 7.2a2.5 2.5 0 0 0-1.8-1.8C18.2 5 12 5 12 5s-6.2 0-7.8.4A2.5 2.5 0 0 0 2.4 7.2C2 8.8 2 12 2 12s0 3.2.4 4.8a2.5 2.5 0 0 0 1.8 1.8C5.8 19 12 19 12 19s6.2 0 7.8-.4a2.5 2.5 0 0 0 1.8-1.8c.4-1.6.4-4.8.4-4.8s0-3.2-.4-4.8ZM10 15V9l5.2 3L10 15Z" />
    </svg>
  );
}

function RutubeIcon(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <path d="M5 4h8.6c3 0 5 1.6 5 4.3 0 2-1.1 3.4-3 4l3.6 7.7h-3.4l-3.2-7H8V20H5V4Zm3 2.6v3.6h5.4c1.4 0 2.2-.7 2.2-1.8s-.8-1.8-2.2-1.8H8Z" />
    </svg>
  );
}

export const socialIcons: Record<string, (props: IconProps) => React.ReactElement> = {
  Telegram: TelegramIcon,
  WhatsApp: WhatsAppIcon,
  VK: VkIcon,
};

/** Значок системной платформы соцсетей отеля (lib/socialPlatforms.ts) */
export const socialPlatformIcons: Record<SocialPlatform, (props: IconProps) => React.ReactElement> = {
  vk: VkIcon,
  telegram: TelegramIcon,
  max: MaxIcon,
  ok: OkIcon,
  youtube: YouTubeIcon,
  rutube: RutubeIcon,
};
