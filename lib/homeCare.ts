import { listHomeCarePlacements, readHomeCareRow } from "@/lib/db/homeCare";
import { homeCareHiddenReasons, normalizeText, resolveHomeCareText } from "@/lib/homeCareFields";
import { getPublicServiceIndex } from "@/lib/homeCareVisibility";
import type { ImageAsset } from "@/types";

/**
 * «Сервис и забота» на главной для гостя. Блок есть, только если включён показ, есть заголовок и фото и
 * гостю доступно не меньше двух выбранных услуг; иначе null — главная не рисует секцию, как без отзывов.
 *
 * Доступность считается здесь, при каждом чтении, а не при сохранении: услугу скрыли, сняли с
 * публикации или она перестала проходить правило своего представления — она пропала с главной, а её
 * размещение осталось на месте и вернётся вместе с видимостью (lib/homeCareVisibility.ts).
 * Заголовок пункта — публичный заголовок услуги, отдельного заголовка для главной нет; описание — свой
 * текст пункта, иначе публичный текст представления (если короткий), иначе без описания.
 * Ссылка «Все услуги отеля» — системная, не настройка блока (components/landing/Care.tsx).
 */
export interface HomeCareItem {
  id: string;
  title: string;
  description?: string;
}

export interface HomeCareBlock {
  eyebrow?: string;
  heading: string;
  intro?: string;
  image: ImageAsset;
  items: HomeCareItem[];
}

export function getHomeCare(): HomeCareBlock | null {
  const row = readHomeCareRow();
  if (!row || !row.enabled) return null;
  const heading = normalizeText(row.heading);
  if (!heading || !row.mediaPath) return null;

  const visible = getPublicServiceIndex();
  const items = listHomeCarePlacements().flatMap((placement): HomeCareItem[] => {
    // Скрытая с главной остаётся в подборке и в лимите, но гость её не видит и в минимум блока она не считается
    if (placement.hidden) return [];
    const entry = visible.get(placement.serviceId);
    if (!entry) return [];
    const text = resolveHomeCareText(placement.teaser, entry.teaser).text;
    return [{ id: placement.serviceId, title: entry.title, ...(text ? { description: text } : {}) }];
  });
  if (homeCareHiddenReasons({ enabled: true, heading, hasPhoto: true, availableCount: items.length }).length > 0) return null;

  const eyebrow = normalizeText(row.eyebrow);
  const intro = normalizeText(row.intro);
  return {
    ...(eyebrow ? { eyebrow } : {}),
    heading,
    ...(intro ? { intro } : {}),
    image: { src: row.mediaPath, alt: normalizeText(row.mediaAlt) ?? heading, ...(row.mediaFocal ? { focal: row.mediaFocal } : {}) },
    items,
  };
}
