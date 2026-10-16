/**
 * Системные платформы соцсетей отеля: название и порядок выбора задаёт система, владелец выбирает из списка и вводит
 * ссылку. Произвольных названий и загруженных иконок нет. Модуль без зависимостей: его читают и браузер (список выбора,
 * подсказки), и сервер (проверка ссылок — lib/socialLinkFields.ts), и страницы сайта.
 *
 * Это страницы ОТЕЛЯ в соцсетях (канал, сообщество, профиль организации) — «Мы в соцсетях». Telegram и WhatsApp для личной
 * связи — отдельные контакты (hotel_contacts), а не записи этого списка: у отеля может быть и личный Telegram, и канал.
 */
export const SOCIAL_PLATFORMS = [
  { id: "vk", label: "ВКонтакте", example: "vk.com/panorama_hotel" },
  { id: "telegram", label: "Telegram", example: "t.me/panorama_hotel" },
  { id: "max", label: "MAX", example: "max.ru/panorama_hotel" },
  { id: "ok", label: "Одноклассники", example: "ok.ru/group/…" },
  { id: "youtube", label: "YouTube", example: "youtube.com/@panorama_hotel" },
  { id: "rutube", label: "Rutube", example: "rutube.ru/channel/…" },
] as const;

export type SocialPlatform = (typeof SOCIAL_PLATFORMS)[number]["id"];

/** Одна запись каждой платформы, поэтому предел списка — число платформ */
export const SOCIAL_LINKS_MAX = SOCIAL_PLATFORMS.length;

/** Предел длины ссылки: как у остальных ссылок контактов (lib/hotelContactLimits.ts) */
export const SOCIAL_URL_MAX = 500;

export function isSocialPlatform(value: unknown): value is SocialPlatform {
  return typeof value === "string" && SOCIAL_PLATFORMS.some((platform) => platform.id === value);
}

export function socialPlatformLabel(platform: SocialPlatform): string {
  return SOCIAL_PLATFORMS.find((entry) => entry.id === platform)!.label;
}

/** Запись списка: платформа и проверенная ссылка (https) */
export interface SocialLinkItem {
  platform: SocialPlatform;
  url: string;
}

/** Страница отеля в соцсети в том виде, в каком её показывает сайт */
export interface SocialNetworkLink {
  platform: SocialPlatform;
  /** Название платформы: «ВКонтакте», без повторов вроде «VK + VK» */
  label: string;
  href: string;
}
