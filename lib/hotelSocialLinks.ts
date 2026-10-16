import { revalidatePath } from "next/cache";
import { db } from "@/lib/db";
import { readSocialLinks, replaceSocialLinks, type SocialLinksSnapshot, type SocialLinksWrite } from "@/lib/db/hotelSocialLinks";
import { socialPlatformLabel, type SocialLinkItem, type SocialNetworkLink } from "@/lib/socialPlatforms";

/**
 * Страницы отеля в соцсетях — единственный источник для подвала и страницы «Контакты»: упорядоченный список
 * (таблица hotel_social_links, lib/db/hotelSocialLinks.ts). Название и иконку платформы задаёт система, ссылку и порядок —
 * владелец. Прежнее поле «страница ВКонтакте» в контактах отеля сайт больше не читает.
 *
 * Telegram и WhatsApp для связи — не здесь, а в контактах отеля (hotelMessengerLinks, lib/hotelContactLinks.ts).
 */

/** Для сайта: в порядке списка, с названием платформы; пустой список — соцсетей нет, секций и значков тоже */
export function getHotelSocialLinks(): SocialNetworkLink[] {
  return readSocialLinks(db).items.map(toNetworkLink);
}

export const toNetworkLink = (item: SocialLinkItem): SocialNetworkLink => ({
  platform: item.platform,
  label: socialPlatformLabel(item.platform),
  href: item.url,
});

/** Для админки: список и версия, с которой открыт экран */
export function getHotelSocialLinksSnapshot(): SocialLinksSnapshot {
  return readSocialLinks(db);
}

/**
 * Сохранить список целиком и обновить сайт. Соцсети стоят в подвале каждой страницы, а часть страниц собрана заранее
 * (`/legal/details`, `/info/*`, 404): без сброса кеша они показывали бы старый список до следующей сборки, поэтому
 * сбрасывается весь кеш страниц — как после записи контактов.
 */
export function saveHotelSocialLinks(items: readonly SocialLinkItem[], version: string): SocialLinksWrite {
  const result = replaceSocialLinks(db, items, version);
  if (result.ok) revalidatePath("/", "layout");
  return result;
}
